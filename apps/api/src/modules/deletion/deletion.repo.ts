import type { DeletionJobStatus, DeletionJobSummary } from "@virallens/shared";
import type { Pool } from "pg";
import { withTransaction } from "../../lib/db.js";
import { ConflictError, NotFoundError } from "../../lib/errors.js";

interface DeletionJobRow {
  id: string;
  user_id: string;
  document_id: string | null;
  document_title: string | null;
  scope: "document" | "account";
  storage_keys: string[];
  status: DeletionJobStatus;
  retry_count: number;
  max_attempts: number;
  error_message: string | null;
  storage_cleaned_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ClaimedDeletionJob {
  jobId: string;
  userId: string;
  documentId: string | null;
  documentTitle: string | null;
  scope: "document" | "account";
  storageKeys: string[];
  retryCount: number;
  maxAttempts: number;
}

function mapDeletionJob(row: DeletionJobRow): DeletionJobSummary {
  const keys = Array.isArray(row.storage_keys) ? row.storage_keys : [];
  return {
    id: row.id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    scope: row.scope,
    status: row.status,
    retryCount: row.retry_count,
    maxAttempts: row.max_attempts,
    remainingStorageObjects: keys.length,
    errorMessage: row.error_message,
    storageCleanedAt: row.storage_cleaned_at ? row.storage_cleaned_at.toISOString() : null,
    startedAt: row.started_at ? row.started_at.toISOString() : null,
    completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export type InitiateDeletionResult =
  | { kind: "not_found" }
  | { kind: "queued"; job: DeletionJobSummary }
  | { kind: "requeued"; job: DeletionJobSummary }
  | { kind: "existing"; job: DeletionJobSummary };

export class DeletionRepository {
  constructor(private readonly pool: Pool) {}

  async initiateDocumentDeletion(
    userId: string,
    documentId: string
  ): Promise<InitiateDeletionResult> {
    return withTransaction(this.pool, async (client) => {
      const docRes = await client.query<{
        id: string;
        title: string;
        deleted_at: Date | null;
      }>(
        `SELECT id, title, deleted_at
         FROM documents
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [documentId, userId]
      );
      const doc = docRes.rows[0];

      if (!doc) {
        const existingJobRes = await client.query<DeletionJobRow>(
          `SELECT *
           FROM deletion_jobs
           WHERE user_id = $1 AND document_id = $2 AND scope = 'document'
           ORDER BY created_at DESC
           LIMIT 1`,
          [userId, documentId]
        );
        const existingJob = existingJobRes.rows[0];
        if (!existingJob) {
          return { kind: "not_found" };
        }
        return { kind: "existing", job: mapDeletionJob(existingJob) };
      }

      if (doc.deleted_at !== null) {
        const existingJobRes = await client.query<DeletionJobRow>(
          `SELECT *
           FROM deletion_jobs
           WHERE user_id = $1 AND document_id = $2 AND scope = 'document'
           ORDER BY created_at DESC
           LIMIT 1
           FOR UPDATE`,
          [userId, documentId]
        );
        const existingJob = existingJobRes.rows[0];
        if (existingJob) {
          if (existingJob.status === "failed") {
            const retryRes = await client.query<DeletionJobRow>(
              `UPDATE deletion_jobs
               SET status = 'pending',
                   run_after = NOW(),
                   locked_at = NULL,
                   locked_by = NULL,
                   error_message = NULL
               WHERE id = $1 AND user_id = $2
               RETURNING *`,
              [existingJob.id, userId]
            );
            return { kind: "requeued", job: mapDeletionJob(retryRes.rows[0]!) };
          }
          return { kind: "existing", job: mapDeletionJob(existingJob) };
        }
      }

      const keysRes = await client.query<{ storage_key: string }>(
        `SELECT storage_key
         FROM document_versions
         WHERE document_id = $1 AND user_id = $2
         ORDER BY version_number ASC`,
        [documentId, userId]
      );
      const storageKeys = [
        ...new Set(keysRes.rows.map((r) => r.storage_key).filter((k) => k.length > 0)),
      ];

      // Immediately quarantine document, scrub derived search/citation data, and clean conversations
      // so deleted PDF content can never appear in retrieval or follow-up queries.
      await client.query(
        `UPDATE document_versions
         SET is_active = false
         WHERE document_id = $1 AND user_id = $2`,
        [documentId, userId]
      );

      await client.query(
        `UPDATE documents
         SET deleted_at = COALESCE(deleted_at, NOW()),
             active_version_id = NULL
         WHERE id = $1 AND user_id = $2`,
        [documentId, userId]
      );

      await client.query(
        `DELETE FROM citations
         WHERE document_id = $1 AND user_id = $2`,
        [documentId, userId]
      );

      await client.query(
        `DELETE FROM document_chunks
         WHERE document_id = $1 AND user_id = $2`,
        [documentId, userId]
      );

      await client.query(
        `DELETE FROM document_extracted_units
         WHERE document_id = $1 AND user_id = $2`,
        [documentId, userId]
      );

      await client.query(
        `DELETE FROM conversations
         WHERE user_id = $2
           AND (
             document_id = $1
             OR (
               document_id IS NULL
               AND cardinality(selected_document_ids) > 0
               AND array_length(array_remove(selected_document_ids, $1), 1) IS NULL
             )
           )`,
        [documentId, userId]
      );

      await client.query(
        `UPDATE conversations
         SET selected_document_ids = array_remove(selected_document_ids, $1)
         WHERE user_id = $2 AND $1 = ANY(selected_document_ids)`,
        [documentId, userId]
      );

      await client.query(
        `UPDATE processing_jobs
         SET status = 'failed',
             locked_at = NULL,
             locked_by = NULL,
             completed_at = NOW(),
             error_code = 'DOCUMENT_DELETED',
             error_message = 'Cancelled because document deletion was requested.'
         WHERE document_id = $1 AND user_id = $2 AND status IN ('pending', 'processing')`,
        [documentId, userId]
      );

      const jobRes = await client.query<DeletionJobRow>(
        `INSERT INTO deletion_jobs (
           user_id,
           document_id,
           document_title,
           scope,
           storage_keys,
           status,
           metadata
         )
         VALUES ($1, $2, $3, 'document', $4::jsonb, 'pending', $5::jsonb)
         RETURNING *`,
        [
          userId,
          documentId,
          doc.title,
          JSON.stringify(storageKeys),
          JSON.stringify({ initialObjectCount: storageKeys.length }),
        ]
      );

      return { kind: "queued", job: mapDeletionJob(jobRes.rows[0]!) };
    });
  }

  async listDeletionJobsByUser(userId: string, limit = 25): Promise<DeletionJobSummary[]> {
    const res = await this.pool.query<DeletionJobRow>(
      `SELECT *
       FROM deletion_jobs
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows.map(mapDeletionJob);
  }

  async findDeletionJobByUser(userId: string, jobId: string): Promise<DeletionJobSummary | null> {
    const res = await this.pool.query<DeletionJobRow>(
      `SELECT *
       FROM deletion_jobs
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [jobId, userId]
    );
    return res.rows[0] ? mapDeletionJob(res.rows[0]) : null;
  }

  async retryDeletionJobByUser(userId: string, jobId: string): Promise<DeletionJobSummary> {
    return withTransaction(this.pool, async (client) => {
      const existingRes = await client.query<DeletionJobRow>(
        `SELECT *
         FROM deletion_jobs
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [jobId, userId]
      );
      const job = existingRes.rows[0];
      if (!job) {
        throw new NotFoundError("Deletion job not found.", "DELETION_JOB_NOT_FOUND");
      }
      if (job.status === "completed") {
        throw new ConflictError(
          "Document deletion cleanup has already completed.",
          "DELETION_ALREADY_COMPLETED"
        );
      }
      if (job.status === "pending" || job.status === "processing") {
        throw new ConflictError(
          "Deletion cleanup is already queued or running.",
          "DELETION_ALREADY_ACTIVE"
        );
      }

      const updatedRes = await client.query<DeletionJobRow>(
        `UPDATE deletion_jobs
         SET status = 'pending',
             run_after = NOW(),
             locked_at = NULL,
             locked_by = NULL,
             error_message = NULL
         WHERE id = $1 AND user_id = $2
         RETURNING *`,
        [jobId, userId]
      );
      return mapDeletionJob(updatedRes.rows[0]!);
    });
  }

  async recoverStaleJobs(staleTimeoutSeconds = 300): Promise<{ requeued: number; failed: number }> {
    return withTransaction(this.pool, async (client) => {
      const requeueRes = await client.query(
        `UPDATE deletion_jobs
         SET status = 'pending',
             locked_at = NULL,
             locked_by = NULL,
             run_after = NOW(),
             retry_count = retry_count + 1,
             error_message = 'Worker lock expired during deletion cleanup; job requeued.'
         WHERE status = 'processing'
           AND locked_at < NOW() - ($1::int * INTERVAL '1 second')
           AND retry_count + 1 < max_attempts`,
        [staleTimeoutSeconds]
      );

      const failRes = await client.query(
        `UPDATE deletion_jobs
         SET status = 'failed',
             locked_at = NULL,
             locked_by = NULL,
             completed_at = NOW(),
             retry_count = retry_count + 1,
             error_message = 'Deletion cleanup timed out repeatedly and exhausted automatic retries.'
         WHERE status = 'processing'
           AND locked_at < NOW() - ($1::int * INTERVAL '1 second')
           AND retry_count + 1 >= max_attempts`,
        [staleTimeoutSeconds]
      );

      return {
        requeued: requeueRes.rowCount ?? 0,
        failed: failRes.rowCount ?? 0,
      };
    });
  }

  async claimNextJob(workerId: string): Promise<ClaimedDeletionJob | null> {
    return withTransaction(this.pool, async (client) => {
      const res = await client.query<DeletionJobRow>(
        `WITH next_job AS (
           SELECT id
           FROM deletion_jobs
           WHERE status = 'pending'
             AND run_after <= NOW()
           ORDER BY run_after ASC, created_at ASC
           FOR UPDATE SKIP LOCKED
           LIMIT 1
         )
         UPDATE deletion_jobs dj
         SET status = 'processing',
             locked_at = NOW(),
             locked_by = $1,
             started_at = COALESCE(dj.started_at, NOW())
         FROM next_job
         WHERE dj.id = next_job.id
         RETURNING dj.*`,
        [workerId]
      );
      const row = res.rows[0];
      if (!row) {
        return null;
      }
      return {
        jobId: row.id,
        userId: row.user_id,
        documentId: row.document_id,
        documentTitle: row.document_title,
        scope: row.scope,
        storageKeys: Array.isArray(row.storage_keys) ? row.storage_keys : [],
        retryCount: row.retry_count,
        maxAttempts: row.max_attempts,
      };
    });
  }

  async markStorageCleanedAndFinalizeDeletion(input: {
    jobId: string;
    userId: string;
    documentId: string | null;
    scope: "document" | "account";
  }): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE deletion_jobs
         SET storage_cleaned_at = COALESCE(storage_cleaned_at, NOW()),
             storage_keys = '[]'::jsonb
         WHERE id = $1 AND user_id = $2`,
        [input.jobId, input.userId]
      );

      if (input.scope === "document" && input.documentId) {
        // Delete multi-doc conversations whose last remaining selected document was just deleted
        // so turn history never silently widens to search unrelated library documents.
        await client.query(
          `DELETE FROM conversations
           WHERE user_id = $2
             AND document_id IS NULL
             AND cardinality(selected_document_ids) > 0
             AND array_length(array_remove(selected_document_ids, $1), 1) IS NULL`,
          [input.documentId, input.userId]
        );

        // Scrub document ID from remaining multi-document conversation scopes so zero dangling references remain
        await client.query(
          `UPDATE conversations
           SET selected_document_ids = array_remove(selected_document_ids, $1)
           WHERE user_id = $2 AND $1 = ANY(selected_document_ids)`,
          [input.documentId, input.userId]
        );

        // Hard delete removes documents -> versions -> extracted_units -> chunks (vectors + FTS) -> processing_jobs -> citations -> single-doc conversations
        await client.query(
          `DELETE FROM documents
           WHERE id = $1 AND user_id = $2`,
          [input.documentId, input.userId]
        );
      }

      await client.query(
        `UPDATE deletion_jobs
         SET status = 'completed',
             storage_keys = '[]'::jsonb,
             locked_at = NULL,
             locked_by = NULL,
             completed_at = NOW(),
             error_message = NULL
         WHERE id = $1 AND user_id = $2`,
        [input.jobId, input.userId]
      );
    });
  }

  async initiateAccountDeletionAndPurgeUser(userId: string): Promise<{
    deletedDocumentCount: number;
    deletionJobId: string | null;
    storageKeysCount: number;
  }> {
    return withTransaction(this.pool, async (client) => {
      const docCountRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM documents WHERE user_id = $1`,
        [userId]
      );
      const deletedDocumentCount = docCountRes.rows[0]?.cnt ?? 0;

      const versionKeysRes = await client.query<{ storage_key: string }>(
        `SELECT storage_key
         FROM document_versions
         WHERE user_id = $1`,
        [userId]
      );
      const pendingJobKeysRes = await client.query<{ storage_keys: string[] }>(
        `SELECT storage_keys
         FROM deletion_jobs
         WHERE user_id = $1 AND status <> 'completed'`,
        [userId]
      );

      const allKeys = new Set<string>();
      for (const row of versionKeysRes.rows) {
        if (row.storage_key) allKeys.add(row.storage_key);
      }
      for (const row of pendingJobKeysRes.rows) {
        if (Array.isArray(row.storage_keys)) {
          for (const key of row.storage_keys) {
            if (typeof key === "string" && key.length > 0) allKeys.add(key);
          }
        }
      }
      const storageKeys = [...allKeys];

      let deletionJobId: string | null = null;
      if (storageKeys.length > 0) {
        await client.query(
          `UPDATE deletion_jobs
           SET status = 'completed',
               storage_keys = '[]'::jsonb,
               locked_at = NULL,
               locked_by = NULL,
               completed_at = COALESCE(completed_at, NOW()),
               error_message = 'Superseded by account deletion job.'
           WHERE user_id = $1 AND status IN ('pending', 'processing', 'failed')`,
          [userId]
        );

        const jobRes = await client.query<{ id: string }>(
          `INSERT INTO deletion_jobs (user_id, document_id, document_title, scope, storage_keys, status)
           VALUES ($1, NULL, 'Account Deletion Cleanup', 'account', $2::jsonb, 'pending')
           RETURNING id`,
          [userId, JSON.stringify(storageKeys)]
        );
        deletionJobId = jobRes.rows[0]?.id ?? null;
      }

      // Immediately purge user row (cascades documents, versions, chunks, units, jobs, conversations, messages, citations)
      await client.query(`DELETE FROM users WHERE id = $1`, [userId]);

      return {
        deletedDocumentCount,
        deletionJobId,
        storageKeysCount: storageKeys.length,
      };
    });
  }

  async markDeletionFailure(input: {
    jobId: string;
    userId: string;
    remainingKeys: readonly string[];
    errorMessage: string;
    retryBaseDelaySeconds: number;
  }): Promise<{ scheduledRetry: boolean }> {
    return withTransaction(this.pool, async (client) => {
      const res = await client.query<{ retry_count: number; max_attempts: number }>(
        `SELECT retry_count, max_attempts
         FROM deletion_jobs
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [input.jobId, input.userId]
      );
      const row = res.rows[0];
      if (!row) {
        return { scheduledRetry: false };
      }

      const nextRetryCount = row.retry_count + 1;
      const canRetry = nextRetryCount < row.max_attempts;

      if (canRetry) {
        const backoffSeconds = Math.min(
          60,
          Math.pow(2, nextRetryCount) * Math.max(0, input.retryBaseDelaySeconds)
        );
        await client.query(
          `UPDATE deletion_jobs
           SET status = 'pending',
               retry_count = $2,
               storage_keys = $3::jsonb,
               run_after = NOW() + ($4::int * INTERVAL '1 second'),
               locked_at = NULL,
               locked_by = NULL,
               error_message = $5
           WHERE id = $1 AND user_id = $6`,
          [
            input.jobId,
            nextRetryCount,
            JSON.stringify([...input.remainingKeys]),
            backoffSeconds,
            input.errorMessage.slice(0, 1000),
            input.userId,
          ]
        );
        return { scheduledRetry: true };
      }

      await client.query(
        `UPDATE deletion_jobs
         SET status = 'failed',
             retry_count = $2,
             storage_keys = $3::jsonb,
             locked_at = NULL,
             locked_by = NULL,
             completed_at = NOW(),
             error_message = $4
         WHERE id = $1 AND user_id = $5`,
        [
          input.jobId,
          nextRetryCount,
          JSON.stringify([...input.remainingKeys]),
          input.errorMessage.slice(0, 1000),
          input.userId,
        ]
      );
      return { scheduledRetry: false };
    });
  }
}
