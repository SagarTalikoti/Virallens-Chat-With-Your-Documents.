import path from "node:path";
import { createRequire } from "node:module";
import { createWorker, type Worker } from "tesseract.js";
import type { OcrProvider } from "../types.js";

const require = createRequire(import.meta.url);

export class TesseractOcrProvider implements OcrProvider {
  public readonly providerName = "tesseract-js-eng";
  private workerPromise: Promise<Worker> | null = null;

  private async getWorker(): Promise<Worker> {
    if (!this.workerPromise) {
      const engData = require("@tesseract.js-data/eng") as {
        code: string;
        gzip: boolean;
        langPath: string;
      };
      const langPath = path.resolve(engData.langPath);
      this.workerPromise = createWorker(engData.code, 1, {
        langPath,
        gzip: engData.gzip,
        cacheMethod: "none",
      });
    }
    return this.workerPromise;
  }

  async recognizeImage(
    imageBuffer: Buffer,
    _mimeType: string
  ): Promise<{ text: string; confidence?: number }> {
    const worker = await this.getWorker();
    const { data } = await worker.recognize(imageBuffer);
    return {
      text: data.text.trim(),
      confidence: typeof data.confidence === "number" ? data.confidence / 100 : undefined,
    };
  }

  async terminate(): Promise<void> {
    if (this.workerPromise) {
      const worker = await this.workerPromise;
      this.workerPromise = null;
      await worker.terminate();
    }
  }
}
