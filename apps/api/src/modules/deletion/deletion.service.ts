import type {
  DeleteDocumentResponse,
  DeletionJobListResponse,
  DeletionJobSummary,
} from "@virallens/shared";
import { NotFoundError } from "../../lib/errors.js";
import type { DeletionRepository } from "./deletion.repo.js";

export class DeletionService {
  constructor(private readonly repo: DeletionRepository) {}

  async requestDocumentDeletion(
    userId: string,
    documentId: string
  ): Promise<DeleteDocumentResponse> {
    const result = await this.repo.initiateDocumentDeletion(userId, documentId);
    if (result.kind === "not_found") {
      throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
    }

    const alreadyQueued = result.kind === "existing";
    const job = result.job;

    let message =
      "Document quarantined and removed from search. Storage and database cleanup is queued.";
    if (job.status === "completed") {
      message = "Document and all associated storage and database records have been deleted.";
    } else if (alreadyQueued) {
      message =
        "Document deletion is already queued and awaiting storage/database cleanup completion.";
    } else if (result.kind === "requeued") {
      message = "Failed deletion cleanup was re-queued for retry.";
    }

    return {
      documentId,
      status: job.status,
      alreadyQueued,
      message,
      deletionJob: job,
    };
  }

  async listDeletionJobs(userId: string): Promise<DeletionJobListResponse> {
    const jobs = await this.repo.listDeletionJobsByUser(userId);
    return {
      jobs,
      total: jobs.length,
    };
  }

  async getDeletionJob(userId: string, jobId: string): Promise<DeletionJobSummary> {
    const job = await this.repo.findDeletionJobByUser(userId, jobId);
    if (!job) {
      throw new NotFoundError("Deletion job not found.", "DELETION_JOB_NOT_FOUND");
    }
    return job;
  }

  async retryDeletionJob(userId: string, jobId: string): Promise<DeletionJobSummary> {
    return this.repo.retryDeletionJobByUser(userId, jobId);
  }

  async deleteAccountAndData(userId: string): Promise<{
    deletedDocumentCount: number;
    deletionJobId: string | null;
    storageKeysCount: number;
  }> {
    return this.repo.initiateAccountDeletionAndPurgeUser(userId);
  }
}
