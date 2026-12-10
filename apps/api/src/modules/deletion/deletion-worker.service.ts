import crypto from "node:crypto";
import type pino from "pino";
import type { StorageProvider } from "../storage/storage.types.js";
import type { DeletionRepository } from "./deletion.repo.js";

export interface DeletionWorkerConfig {
  workerId?: string;
  retryBaseDelaySeconds?: number;
}

export class DeletionWorkerService {
  public readonly workerId: string;
  private readonly retryBaseDelaySeconds: number;

  constructor(
    private readonly repo: DeletionRepository,
    private readonly storage: StorageProvider,
    private readonly logger: pino.Logger,
    config: DeletionWorkerConfig = {}
  ) {
    this.workerId = config.workerId ?? `del_worker_${crypto.randomUUID().slice(0, 8)}`;
    this.retryBaseDelaySeconds = config.retryBaseDelaySeconds ?? 2;
  }

  async recoverStaleJobs(staleTimeoutSeconds = 300): Promise<void> {
    const recovered = await this.repo.recoverStaleJobs(staleTimeoutSeconds);
    if (recovered.requeued > 0 || recovered.failed > 0) {
      this.logger.warn(recovered, "Recovered stale deletion cleanup jobs");
    }
  }

  async processNextJob(): Promise<boolean> {
    const job = await this.repo.claimNextJob(this.workerId);
    if (!job) {
      return false;
    }

    const logCtx = {
      workerId: this.workerId,
      jobId: job.jobId,
      userId: job.userId,
      documentId: job.documentId,
      scope: job.scope,
      objectCount: job.storageKeys.length,
      attempt: job.retryCount + 1,
    };

    this.logger.info(logCtx, "Claimed durable deletion cleanup job");

    const remainingKeys = [...job.storageKeys];

    try {
      while (remainingKeys.length > 0) {
        const key = remainingKeys[0]!;
        await this.storage.deleteObject(key);
        remainingKeys.shift();
      }

      await this.repo.markStorageCleanedAndFinalizeDeletion({
        jobId: job.jobId,
        userId: job.userId,
        documentId: job.documentId,
        scope: job.scope,
      });

      this.logger.info(logCtx, "Completed verified storage and database deletion cleanup");
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : "Failed to clean up document storage or database.";

      const outcome = await this.repo.markDeletionFailure({
        jobId: job.jobId,
        userId: job.userId,
        remainingKeys,
        errorMessage,
        retryBaseDelaySeconds: this.retryBaseDelaySeconds,
      });

      this.logger.warn(
        {
          ...logCtx,
          remainingObjectCount: remainingKeys.length,
          scheduledRetry: outcome.scheduledRetry,
        },
        "Deletion cleanup failed"
      );
    }

    return true;
  }
}
