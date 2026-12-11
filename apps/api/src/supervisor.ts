import { spawn, type SpawnOptions } from "node:child_process";
import type pino from "pino";

export interface SupervisedChildProcess {
  pid?: number;
  killed: boolean;
  kill(signal?: NodeJS.Signals | number): boolean;
  send?(message: unknown): boolean;
  on(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void
  ): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  on(event: "message", listener: (message: unknown) => void): unknown;
}

export type SpawnChildFn = (
  command: string,
  args: string[],
  options: SpawnOptions
) => SupervisedChildProcess;

export interface ProcessSupervisorConfig {
  nodeExecutable?: string;
  apiScriptPath: string;
  workerScriptPath: string;
  apiExecArgv?: string[];
  workerExecArgv?: string[];
  env?: NodeJS.ProcessEnv;
  logger: pino.Logger;
  spawnFn?: SpawnChildFn;
  workerRestartBaseMs?: number;
  workerRestartMaxMs?: number;
  maxWorkerRestarts?: number;
  workerRestartWindowMs?: number;
  shutdownTimeoutMs?: number;
  onFatalExit?: (code: number) => void;
}

function defaultSpawnFn(
  command: string,
  args: string[],
  options: SpawnOptions
): SupervisedChildProcess {
  return spawn(command, args, options);
}

/**
 * Supervises one Express API process and one singleton background worker process
 * inside a single Render Web Service container with graceful signal handling,
 * IPC job-enqueue wakeups, and bounded OOM/crash recovery.
 */
export class ProcessSupervisor {
  private readonly nodeExecutable: string;
  private readonly spawnFn: SpawnChildFn;
  private readonly workerRestartBaseMs: number;
  private readonly workerRestartMaxMs: number;
  private readonly maxWorkerRestarts: number;
  private readonly workerRestartWindowMs: number;
  private readonly shutdownTimeoutMs: number;

  private apiChild: SupervisedChildProcess | null = null;
  private workerChild: SupervisedChildProcess | null = null;
  private running = false;
  private shuttingDown = false;
  private workerRestartTimer: NodeJS.Timeout | null = null;
  private workerRestartTimestamps: number[] = [];
  private stopPromise: Promise<number> | null = null;

  constructor(private readonly config: ProcessSupervisorConfig) {
    this.nodeExecutable = config.nodeExecutable ?? process.execPath;
    this.spawnFn = config.spawnFn ?? defaultSpawnFn;
    this.workerRestartBaseMs = config.workerRestartBaseMs ?? 1_000;
    this.workerRestartMaxMs = config.workerRestartMaxMs ?? 30_000;
    this.maxWorkerRestarts = config.maxWorkerRestarts ?? 5;
    this.workerRestartWindowMs = config.workerRestartWindowMs ?? 120_000;
    this.shutdownTimeoutMs = config.shutdownTimeoutMs ?? 12_000;
  }

  public getStatus(): {
    running: boolean;
    shuttingDown: boolean;
    apiPid: number | null;
    workerPid: number | null;
    workerRestartsInWindow: number;
  } {
    this.pruneRestartWindow(Date.now());
    return {
      running: this.running,
      shuttingDown: this.shuttingDown,
      apiPid: this.apiChild?.pid ?? null,
      workerPid: this.workerChild?.pid ?? null,
      workerRestartsInWindow: this.workerRestartTimestamps.length,
    };
  }

  public start(): void {
    if (this.running || this.apiChild || this.workerChild) {
      throw new Error("ProcessSupervisor is already running; duplicate worker start prevented.");
    }
    this.running = true;
    this.shuttingDown = false;
    this.spawnApi();
    this.spawnWorker();
  }

  private buildChildEnv(): NodeJS.ProcessEnv {
    return {
      ...(this.config.env ?? process.env),
      VIRALLENS_SUPERVISED: "1",
    };
  }

  private spawnApi(): void {
    const args = [...(this.config.apiExecArgv ?? []), this.config.apiScriptPath];
    const child = this.spawnFn(this.nodeExecutable, args, {
      env: this.buildChildEnv(),
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    this.apiChild = child;
    this.config.logger.info({ pid: child.pid, role: "api" }, "Started supervised API process");

    child.on("message", (msg: unknown) => {
      if (typeof msg === "object" && msg !== null && "type" in msg && msg.type === "job_enqueued") {
        this.wakeWorker();
      }
    });

    child.on("error", (err) => {
      this.config.logger.error({ err, role: "api" }, "Supervised API process error");
    });

    child.on("exit", (code, signal) => {
      if (this.apiChild === child) {
        this.apiChild = null;
      }
      if (this.shuttingDown) {
        return;
      }

      this.config.logger.fatal(
        { role: "api", code, signal },
        "Supervised API process exited unexpectedly; terminating container"
      );
      void this.stop("SIGTERM").finally(() => {
        this.config.onFatalExit?.(code && code > 0 ? code : 1);
      });
    });
  }

  private spawnWorker(): void {
    if (this.shuttingDown || this.workerChild) {
      return;
    }

    const args = [...(this.config.workerExecArgv ?? []), this.config.workerScriptPath];
    const child = this.spawnFn(this.nodeExecutable, args, {
      env: this.buildChildEnv(),
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    this.workerChild = child;
    this.config.logger.info(
      { pid: child.pid, role: "worker" },
      "Started supervised background worker process"
    );

    child.on("error", (err) => {
      this.config.logger.error({ err, role: "worker" }, "Supervised worker process error");
    });

    child.on("exit", (code, signal) => {
      if (this.workerChild === child) {
        this.workerChild = null;
      }
      if (this.shuttingDown) {
        return;
      }

      const likelyOom = signal === "SIGKILL" || code === 137;
      this.config.logger.error(
        { role: "worker", code, signal, likelyOom },
        likelyOom
          ? "Supervised worker process was killed (likely out-of-memory under container limit)"
          : "Supervised worker process exited unexpectedly"
      );

      const now = Date.now();
      this.pruneRestartWindow(now);
      if (this.workerRestartTimestamps.length >= this.maxWorkerRestarts) {
        this.config.logger.fatal(
          {
            role: "worker",
            restartsInWindow: this.workerRestartTimestamps.length,
            windowMs: this.workerRestartWindowMs,
          },
          "Worker exceeded maximum restart threshold; shutting down container"
        );
        void this.stop("SIGTERM").finally(() => {
          this.config.onFatalExit?.(1);
        });
        return;
      }

      const attempt = this.workerRestartTimestamps.length;
      this.workerRestartTimestamps.push(now);
      const delayMs = Math.min(this.workerRestartMaxMs, this.workerRestartBaseMs * 2 ** attempt);

      this.config.logger.warn(
        { role: "worker", restartAttempt: attempt + 1, delayMs },
        "Scheduling supervised worker restart"
      );

      this.workerRestartTimer = setTimeout(() => {
        this.workerRestartTimer = null;
        this.spawnWorker();
      }, delayMs);
      this.workerRestartTimer.unref();
    });
  }

  private pruneRestartWindow(now: number): void {
    this.workerRestartTimestamps = this.workerRestartTimestamps.filter(
      (ts) => now - ts < this.workerRestartWindowMs
    );
  }

  public wakeWorker(): boolean {
    if (this.shuttingDown || !this.workerChild?.send) {
      return false;
    }
    try {
      return this.workerChild.send({ type: "wake" });
    } catch {
      return false;
    }
  }

  public async stop(signal: NodeJS.Signals = "SIGTERM"): Promise<number> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    this.shuttingDown = true;

    if (this.workerRestartTimer) {
      clearTimeout(this.workerRestartTimer);
      this.workerRestartTimer = null;
    }

    const targets = [this.apiChild, this.workerChild].filter(
      (proc): proc is SupervisedChildProcess => proc !== null
    );

    if (targets.length === 0) {
      this.running = false;
      return 0;
    }

    this.config.logger.info(
      { signal, childCount: targets.length },
      "Shutting down supervised processes"
    );

    this.stopPromise = new Promise<number>((resolve) => {
      let remaining = targets.length;
      let exitCode = 0;

      const finishIfDone = () => {
        if (remaining <= 0) {
          clearTimeout(forceTimer);
          this.running = false;
          resolve(exitCode);
        }
      };

      const forceTimer = setTimeout(() => {
        this.config.logger.error("Graceful child shutdown timed out; sending SIGKILL");
        for (const proc of targets) {
          if (!proc.killed) {
            proc.kill("SIGKILL");
          }
        }
        this.running = false;
        resolve(1);
      }, this.shutdownTimeoutMs);
      forceTimer.unref();

      for (const proc of targets) {
        proc.on("exit", (code, sig) => {
          if (code && code !== 0 && !sig) {
            exitCode = code;
          }
          remaining -= 1;
          finishIfDone();
        });
        proc.kill(signal);
      }
    });

    return this.stopPromise;
  }
}
