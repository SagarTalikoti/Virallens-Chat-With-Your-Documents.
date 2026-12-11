export interface AdaptivePollerConfig {
  baseIntervalMs: number;
  maxIntervalMs: number;
  concurrency: number;
  onPoll: () => Promise<boolean>;
  onError?: (err: unknown) => void;
}

/**
 * Coordinates worker job polling with exponential idle backoff to minimize
 * idle Neon PostgreSQL wakeups while supporting instant wake-up via wake().
 */
export class AdaptivePoller {
  private readonly baseIntervalMs: number;
  private readonly maxIntervalMs: number;
  private readonly concurrency: number;
  private readonly onPoll: () => Promise<boolean>;
  private readonly onError?: (err: unknown) => void;

  private running = false;
  private stopping = false;
  private currentDelayMs: number;
  private activeLoops = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private stopResolvers: Array<() => void> = [];

  constructor(config: AdaptivePollerConfig) {
    this.baseIntervalMs = Math.max(50, config.baseIntervalMs);
    this.maxIntervalMs = Math.max(this.baseIntervalMs, config.maxIntervalMs);
    this.concurrency = Math.max(1, config.concurrency);
    this.onPoll = config.onPoll;
    this.onError = config.onError;
    this.currentDelayMs = this.baseIntervalMs;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getCurrentDelayMs(): number {
    return this.currentDelayMs;
  }

  public getActiveCount(): number {
    return this.activeLoops;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.stopping = false;
    this.currentDelayMs = this.baseIntervalMs;
    this.runTick();
  }

  public wake(): void {
    if (!this.running || this.stopping) return;
    this.currentDelayMs = this.baseIntervalMs;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.runTick();
  }

  public async stop(timeoutMs = 15_000): Promise<void> {
    if (!this.running) return;
    this.stopping = true;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.activeLoops === 0) {
      this.running = false;
      return;
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.running = false;
        resolve();
      }, timeoutMs);
      timer.unref();
      this.stopResolvers.push(() => {
        clearTimeout(timer);
        this.running = false;
        resolve();
      });
    });
  }

  private clearTimer(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running || this.stopping) return;
    this.clearTimer();
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.runTick();
    }, delayMs);
    this.pollTimer.unref();
  }

  private runTick(): void {
    if (!this.running || this.stopping) return;
    if (this.activeLoops > 0) return;

    this.clearTimer();

    let anyWorkDone = false;
    let remainingToLaunch = this.concurrency;

    const launchLoop = () => {
      this.activeLoops += 1;
      void (async () => {
        try {
          while (!this.stopping) {
            const worked = await this.onPoll();
            if (!worked) {
              break;
            }
            anyWorkDone = true;
          }
        } catch (err) {
          this.onError?.(err);
        } finally {
          this.activeLoops -= 1;
          if (this.activeLoops === 0) {
            if (this.stopping) {
              const resolvers = this.stopResolvers.splice(0);
              for (const resolve of resolvers) {
                resolve();
              }
            } else if (anyWorkDone) {
              this.currentDelayMs = this.baseIntervalMs;
              this.scheduleNext(this.baseIntervalMs);
            } else {
              const delayToSchedule = this.currentDelayMs;
              this.currentDelayMs = Math.min(this.maxIntervalMs, this.currentDelayMs * 2);
              this.scheduleNext(delayToSchedule);
            }
          }
        }
      })();
    };

    while (remainingToLaunch > 0 && !this.stopping) {
      remainingToLaunch -= 1;
      launchLoop();
    }
  }
}
