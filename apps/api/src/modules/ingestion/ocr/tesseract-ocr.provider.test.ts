import { describe, expect, it, vi } from "vitest";
import { TesseractOcrProvider } from "./tesseract-ocr.provider.js";

describe("TesseractOcrProvider idle memory cleanup", () => {
  it("lazily initializes once and terminates WASM worker after idle timeout", async () => {
    vi.useFakeTimers();
    try {
      const recognize = vi
        .fn()
        .mockResolvedValue({ data: { text: " Invoice #42 ", confidence: 92 } });
      const terminate = vi.fn().mockResolvedValue(undefined);
      const workerFactory = vi.fn().mockResolvedValue({ recognize, terminate });

      const provider = new TesseractOcrProvider({
        idleTerminateMs: 500,
        workerFactory,
      });

      expect(provider.isWorkerActive()).toBe(false);

      const res = await provider.recognizeImage(Buffer.from("png"), "image/png");
      expect(res).toEqual({ text: "Invoice #42", confidence: 0.92 });
      expect(workerFactory).toHaveBeenCalledTimes(1);
      expect(provider.isWorkerActive()).toBe(true);
      expect(terminate).not.toHaveBeenCalled();

      // Advance past idleTerminateMs -> worker is terminated to release ~150-250 MB RAM
      await vi.advanceTimersByTimeAsync(550);
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(provider.isWorkerActive()).toBe(false);

      // Subsequent OCR cleanly re-initializes on demand
      await provider.recognizeImage(Buffer.from("png"), "image/png");
      expect(workerFactory).toHaveBeenCalledTimes(2);
      await provider.terminate();
      expect(terminate).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
