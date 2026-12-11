import path from "node:path";
import { createRequire } from "node:module";
import { createWorker, type Worker } from "tesseract.js";
import type { OcrProvider } from "../types.js";

const require = createRequire(import.meta.url);

export interface TesseractOcrProviderOptions {
  idleTerminateMs?: number;
  workerFactory?: () => Promise<Pick<Worker, "recognize" | "terminate">>;
}

type MinimalOcrWorker = Pick<Worker, "recognize" | "terminate">;

async function defaultCreateTesseractWorker(): Promise<MinimalOcrWorker> {
  const engData = require("@tesseract.js-data/eng") as {
    code: string;
    gzip: boolean;
    langPath: string;
  };
  const langPath = path.resolve(engData.langPath);
  return createWorker(engData.code, 1, {
    langPath,
    gzip: engData.gzip,
    cacheMethod: "none",
  });
}

/**
 * Lazy-initialized Tesseract OCR wrapper that terminates its WASM worker after an
 * idle timeout so ~150-250 MB of native/WASM memory is reclaimed in 512 MB containers.
 */
export class TesseractOcrProvider implements OcrProvider {
  public readonly providerName = "tesseract-js-eng";
  private readonly idleTerminateMs: number;
  private readonly workerFactory: () => Promise<MinimalOcrWorker>;
  private workerPromise: Promise<MinimalOcrWorker> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private inFlight: Promise<unknown> = Promise.resolve();

  constructor(options: TesseractOcrProviderOptions = {}) {
    this.idleTerminateMs = options.idleTerminateMs ?? 15_000;
    this.workerFactory = options.workerFactory ?? defaultCreateTesseractWorker;
  }

  public isWorkerActive(): boolean {
    return this.workerPromise !== null;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleTerminate(): void {
    this.clearIdleTimer();
    if (this.idleTerminateMs === 0) {
      void this.terminate();
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.terminate();
    }, this.idleTerminateMs);
    this.idleTimer.unref();
  }

  private async getWorker(): Promise<MinimalOcrWorker> {
    if (!this.workerPromise) {
      this.workerPromise = this.workerFactory().catch((err: unknown) => {
        this.workerPromise = null;
        throw err;
      });
    }
    return this.workerPromise;
  }

  async recognizeImage(
    imageBuffer: Buffer,
    _mimeType: string
  ): Promise<{ text: string; confidence?: number }> {
    const run = this.inFlight.then(async () => {
      this.clearIdleTimer();
      try {
        const worker = await this.getWorker();
        const { data } = await worker.recognize(imageBuffer);
        return {
          text: data.text.trim(),
          confidence: typeof data.confidence === "number" ? data.confidence / 100 : undefined,
        };
      } finally {
        this.scheduleIdleTerminate();
      }
    });

    this.inFlight = run.catch(() => undefined);
    return run;
  }

  async releaseIdle(): Promise<void> {
    this.clearIdleTimer();
    await this.terminate();
  }

  async terminate(): Promise<void> {
    this.clearIdleTimer();
    const pending = this.inFlight.catch(() => undefined);
    await pending;
    if (this.workerPromise) {
      const workerPromise = this.workerPromise;
      this.workerPromise = null;
      try {
        const worker = await workerPromise;
        await worker.terminate();
      } catch {
        // Ignore worker termination failures during cleanup
      }
    }
  }
}
