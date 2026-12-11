import crypto from "node:crypto";
import type pino from "pino";
import type { IndexingRepository } from "../indexing/indexing.repo.js";
import { IndexingStageError, type DocumentIndexingService } from "../indexing/indexing.service.js";
import type { StorageProvider } from "../storage/storage.types.js";
import type { IngestionRepository } from "./ingestion.repo.js";
import { unsupportedFormatError } from "./registry.js";
import { ExtractionError, type ExtractionLimits, type ExtractorRegistry } from "./types.js";

export interface IngestionWorkerConfig {
  workerId?: string;
  limits: ExtractionLimits;
  indexingRepo?: IndexingRepository;
  indexingService?: DocumentIndexingService;
  onAfterExtraction?: () => Promise<void> | void;
}

function isTransientStorageError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as {
    name?: string;
    code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const status = candidate.$metadata?.httpStatusCode;
  if (status && status >= 500) return true;
  return (
    candidate.code === "ECONNRESET" ||
    candidate.code === "ETIMEDOUT" ||
    candidate.code === "ECONNREFUSED" ||
    candidate.name === "TimeoutError"
  );
}

export class IngestionWorkerService {
  public readonly workerId: string;

  constructor(
    private readonly repo: IngestionRepository,
    private readonly storage: StorageProvider,
    private readonly registry: ExtractorRegistry,
    private readonly logger: pino.Logger,
    private readonly config: IngestionWorkerConfig
  ) {
    this.workerId = config.workerId ?? `worker_${crypto.randomUUID().slice(0, 8)}`;
  }

  async recoverStaleJobs(staleTimeoutSeconds = 300): Promise<void> {
    const recovered = await this.repo.recoverStaleJobs(staleTimeoutSeconds);
    if (recovered.requeued > 0 || recovered.failed > 0) {
      this.logger.warn(recovered, "Recovered stale ingestion jobs");
    }
  }

  /**
   * Claims and processes at most one queued job.
   * Runs Stage 6 extraction (when needed) and Stage 7 chunking/embeddings/indexing (when configured).
   * Returns true if a job was claimed (whether it succeeded or failed), false if queue was empty.
   */
  async processNextJob(): Promise<boolean> {
    const job = await this.repo.claimNextJob(this.workerId);
    if (!job) {
      return false;
    }

    const hasIndexing = Boolean(this.config.indexingRepo && this.config.indexingService);
    const logCtx = {
      workerId: this.workerId,
      jobId: job.jobId,
      documentId: job.documentId,
      versionId: job.versionId,
      userId: job.userId,
      detectedFormat: job.detectedFormat,
      attempt: job.retryCount + 1,
    };

    this.logger.info(logCtx, "Claimed document ingestion job");

    let stage: "extraction" | "indexing" =
      job.extractionStatus === "succeeded" && hasIndexing ? "indexing" : "extraction";

    try {
      if (stage === "extraction") {
        try {
          if (job.fileSizeBytes > this.config.limits.maxFileSizeBytes) {
            throw new ExtractionError(
              "FILE_SIZE_LIMIT_EXCEEDED",
              "Stored file exceeds maximum extraction size limit."
            );
          }

          const extractor = this.registry.resolve(job.detectedFormat);
          if (!extractor) {
            throw unsupportedFormatError(job.detectedFormat);
          }

          let storedObject;
          try {
            storedObject = await this.storage.getObjectStream(job.storageKey);
          } catch (storageErr) {
            throw new ExtractionError(
              "STORAGE_READ_ERROR",
              `Unable to read file from private storage: ${
                storageErr instanceof Error ? storageErr.message : "unknown error"
              }`,
              { retryable: isTransientStorageError(storageErr) }
            );
          }

          const result = await extractor.extract({
            stream: storedObject.stream,
            fileSizeBytes: job.fileSizeBytes,
            detectedFormat: job.detectedFormat,
            fileExtension: job.fileExtension,
            originalFilename: job.originalFilename,
            limits: this.config.limits,
          });

          const totalChars = result.units.reduce((sum, u) => sum + u.content.length, 0);
          if (totalChars > this.config.limits.maxExtractedChars) {
            throw new ExtractionError(
              "EXTRACTION_CHAR_LIMIT_EXCEEDED",
              `Extracted text (${totalChars} chars) exceeds maximum allowed limit of ${this.config.limits.maxExtractedChars}.`
            );
          }

          const persistOutcome = await this.repo.markExtractionSuccess({
            jobId: job.jobId,
            documentId: job.documentId,
            versionId: job.versionId,
            userId: job.userId,
            result,
            completeJob: !hasIndexing,
          });

          this.logger.info(
            {
              ...logCtx,
              unitCount: result.units.length,
              ocrUsed: result.ocrUsed,
              warningCount: result.warnings.length,
            },
            "Document extraction completed and persisted"
          );

          if (persistOutcome.skippedDeleted) {
            return true;
          }
        } finally {
          if (this.config.onAfterExtraction) {
            try {
              await this.config.onAfterExtraction();
            } catch (cleanupErr) {
              this.logger.warn(
                { ...logCtx, err: cleanupErr },
                "Post-extraction OCR cleanup failed"
              );
            }
          }
        }
      }

      if (this.config.indexingRepo && this.config.indexingService) {
        stage = "indexing";
        await this.config.indexingService.indexDocumentVersion({
          jobId: job.jobId,
          documentId: job.documentId,
          versionId: job.versionId,
          userId: job.userId,
        });
      }
    } catch (err) {
      if (stage === "indexing" && this.config.indexingRepo) {
        const indexErr =
          err instanceof IndexingStageError
            ? err
            : new IndexingStageError(
                "INDEXING_FAILED",
                err instanceof Error ? err.message : "Document chunking or indexing failed.",
                { retryable: isTransientStorageError(err) }
              );

        const outcome = await this.config.indexingRepo.markIndexingFailure({
          jobId: job.jobId,
          versionId: job.versionId,
          userId: job.userId,
          errorCode: indexErr.code,
          errorMessage: indexErr.message.slice(0, 1000),
          retryable: indexErr.retryable,
        });

        this.logger.warn(
          {
            ...logCtx,
            errorCode: indexErr.code,
            scheduledRetry: outcome.scheduledRetry,
          },
          "Document indexing failed"
        );
        return true;
      }

      const extractionErr =
        err instanceof ExtractionError
          ? err
          : new ExtractionError(
              "EXTRACTION_FAILED",
              err instanceof Error ? err.message : "Document extraction failed.",
              { retryable: isTransientStorageError(err) }
            );

      const outcome = await this.repo.markExtractionFailure({
        jobId: job.jobId,
        versionId: job.versionId,
        userId: job.userId,
        errorCode: extractionErr.code,
        errorMessage: extractionErr.message.slice(0, 1000),
        retryable: extractionErr.retryable,
        unsupported: extractionErr.unsupported,
      });

      this.logger.warn(
        {
          ...logCtx,
          errorCode: extractionErr.code,
          scheduledRetry: outcome.scheduledRetry,
        },
        "Document extraction failed"
      );
    }

    return true;
  }
}
