import { Readable } from "node:stream";
import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { IngestionWorkerService } from "./ingestion-worker.service.js";
import type { ClaimedProcessingJob, IngestionRepository } from "./ingestion.repo.js";
import type { StorageProvider } from "../storage/storage.types.js";
import type { ExtractorRegistry } from "./types.js";

describe("IngestionWorkerService resilience & OCR memory cleanup hook", () => {
  const logger = pino({ level: "silent" });
  const limits = {
    maxFileSizeBytes: 5 * 1024 * 1024,
    maxPdfPages: 50,
    maxSpreadsheetSheets: 20,
    maxPresentationSlides: 50,
    maxExtractedChars: 500_000,
    maxArchiveUncompressedBytes: 20 * 1024 * 1024,
    maxArchiveEntries: 500,
    maxCompressionRatio: 100,
  };

  it("recovers stale interrupted jobs after container sleep or crash", async () => {
    const recoverStaleJobs = vi.fn().mockResolvedValue({ requeued: 2, failed: 0 });
    const worker = new IngestionWorkerService(
      { recoverStaleJobs } as unknown as IngestionRepository,
      {} as StorageProvider,
      {} as ExtractorRegistry,
      logger,
      { limits }
    );

    await worker.recoverStaleJobs(300);
    expect(recoverStaleJobs).toHaveBeenCalledWith(300);
  });

  it("invokes onAfterExtraction cleanup hook even when extraction fails", async () => {
    const claimedJob: ClaimedProcessingJob = {
      jobId: "job-1",
      documentId: "doc-1",
      versionId: "ver-1",
      userId: "user_123",
      retryCount: 0,
      maxAttempts: 3,
      storageKey: "users/user_123/documents/doc-1/ver-1.pdf",
      originalFilename: "corrupt.pdf",
      fileExtension: "pdf",
      detectedFormat: "pdf",
      extractionStatus: "pending",
      fileSizeBytes: 1024,
    };

    const markExtractionFailure = vi.fn().mockResolvedValue({ scheduledRetry: true });
    const onAfterExtraction = vi.fn().mockResolvedValue(undefined);

    const repo = {
      claimNextJob: vi.fn().mockResolvedValue(claimedJob),
      markExtractionFailure,
    } as unknown as IngestionRepository;

    const storage = {
      getObjectStream: vi.fn().mockResolvedValue({
        stream: Readable.from(Buffer.from("not-a-valid-pdf")),
        contentLength: 15,
      }),
    } as unknown as StorageProvider;

    const registry = {
      resolve: vi.fn().mockReturnValue({
        extract: vi.fn().mockRejectedValue(new Error("Corrupted PDF header")),
      }),
    } as unknown as ExtractorRegistry;

    const worker = new IngestionWorkerService(repo, storage, registry, logger, {
      limits,
      onAfterExtraction,
    });

    const processed = await worker.processNextJob();
    expect(processed).toBe(true);
    expect(onAfterExtraction).toHaveBeenCalledTimes(1);
    expect(markExtractionFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "job-1",
        versionId: "ver-1",
        userId: "user_123",
      })
    );
  });
});
