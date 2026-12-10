import type { DocumentExtractedUnit, ExtractionStatus, SourceLocation } from "@virallens/shared";
import type { Pool } from "pg";
import { withTransaction } from "../../lib/db.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../lib/errors.js";
import type { ExtractedTable, ExtractionResult } from "./types.js";

export interface ClaimedProcessingJob {
  jobId: string;
  documentId: string;
  versionId: string;
  userId: string;
  retryCount: number;
  maxAttempts: number;
  storageKey: string;
  originalFilename: string;
  fileExtension: string;
  detectedFormat: string;
  extractionStatus: ExtractionStatus;
  fileSizeBytes: number;
}

interface ClaimedJobRow {
  job_id: string;
  document_id: string;
  version_id: string;
  user_id: string;
  retry_count: number;
  max_attempts: number;
  storage_key: string;
  original_filename: string;
  file_extension: string;
  detected_format: string;
  extraction_status: ExtractionStatus;
  file_size_bytes: string | number;
}

interface ExtractedUnitRow {
  id: string;
  unit_index: number;
  content_type: "text" | "table" | "code" | "email" | "ocr_text";
  content: string;
  source_location: SourceLocation;
  source_label: string;
  section_title: string | null;
  tables: ExtractedTable[];
  created_at: Date;
}

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "23505"
  );
}

export class IngestionRepository {
  constructor(private readonly pool: Pool) {}

  async recoverStaleJobs(staleTimeoutSeconds = 300): Promise<{ requeued: number; failed: number }> {
    return withTransaction(this.pool, async (client) => {
      const requeueRes = await client.query(
        `UPDATE processing_jobs
         SET status = 'pending',
             locked_at = NULL,
             locked_by = NULL,
             run_after = NOW(),
             retry_count = retry_count + 1,
             error_code = 'WORKER_TIMEOUT_RECOVERED',
             error_message = 'Worker lock expired; job requeued for processing.'
         WHERE status = 'processing'
           AND locked_at < NOW() - ($1::int * INTERVAL '1 second')
           AND retry_count + 1 < max_attempts`,
        [staleTimeoutSeconds]
      );

      const failRes = await client.query<{ version_id: string; user_id: string }>(
        `UPDATE processing_jobs
         SET status = 'failed',
             locked_at = NULL,
             locked_by = NULL,
             completed_at = NOW(),
             retry_count = retry_count + 1,
             error_code = 'WORKER_TIMEOUT_EXHAUSTED',
             error_message = 'Processing timed out repeatedly and exhausted retries.'
         WHERE status = 'processing'
           AND locked_at < NOW() - ($1::int * INTERVAL '1 second')
           AND retry_count + 1 >= max_attempts
         RETURNING version_id, user_id`,
        [staleTimeoutSeconds]
      );

      for (const row of failRes.rows) {
        await client.query(
          `UPDATE document_versions
           SET processing_stage = 'failed',
               extraction_status = CASE WHEN extraction_status = 'succeeded' THEN 'succeeded' ELSE 'failed' END,
               embedding_status = CASE WHEN extraction_status = 'succeeded' THEN 'failed' ELSE embedding_status END,
               error_message = 'Processing timed out repeatedly and exhausted retries.',
               processing_completed_at = NOW()
           WHERE id = $1 AND user_id = $2`,
          [row.version_id, row.user_id]
        );
      }

      return {
        requeued: requeueRes.rowCount ?? 0,
        failed: failRes.rowCount ?? 0,
      };
    });
  }

  async claimNextJob(workerId: string): Promise<ClaimedProcessingJob | null> {
    return withTransaction(this.pool, async (client) => {
      const claimRes = await client.query<ClaimedJobRow>(
        `WITH next_job AS (
           SELECT pj.id
           FROM processing_jobs pj
           JOIN documents d ON d.id = pj.document_id AND d.user_id = pj.user_id
           WHERE pj.status = 'pending'
             AND pj.run_after <= NOW()
             AND d.deleted_at IS NULL
           ORDER BY pj.run_after ASC, pj.created_at ASC
           FOR UPDATE OF pj SKIP LOCKED
           LIMIT 1
         ),
         updated_job AS (
           UPDATE processing_jobs pj
           SET status = 'processing',
               locked_at = NOW(),
               locked_by = $1,
               started_at = COALESCE(pj.started_at, NOW())
           FROM next_job
           WHERE pj.id = next_job.id
           RETURNING pj.*
         )
         SELECT
           uj.id AS job_id,
           uj.document_id,
           uj.version_id,
           uj.user_id,
           uj.retry_count,
           uj.max_attempts,
           dv.storage_key,
           d.original_filename,
           dv.file_extension,
           dv.detected_format,
           dv.extraction_status,
           dv.file_size_bytes
         FROM updated_job uj
         JOIN document_versions dv
           ON dv.id = uj.version_id AND dv.document_id = uj.document_id AND dv.user_id = uj.user_id
         JOIN documents d
           ON d.id = uj.document_id AND d.user_id = uj.user_id`,
        [workerId]
      );

      const row = claimRes.rows[0];
      if (!row) {
        return null;
      }

      await client.query(
        `UPDATE document_versions
         SET processing_stage = CASE WHEN extraction_status = 'succeeded' THEN 'chunking' ELSE 'extracting_text' END,
             extraction_status = CASE WHEN extraction_status = 'succeeded' THEN 'succeeded' ELSE 'processing' END,
             embedding_status = CASE WHEN extraction_status = 'succeeded' THEN 'processing' ELSE embedding_status END,
             processing_started_at = COALESCE(processing_started_at, NOW()),
             error_message = NULL
         WHERE id = $1 AND user_id = $2`,
        [row.version_id, row.user_id]
      );

      return {
        jobId: row.job_id,
        documentId: row.document_id,
        versionId: row.version_id,
        userId: row.user_id,
        retryCount: row.retry_count,
        maxAttempts: row.max_attempts,
        storageKey: row.storage_key,
        originalFilename: row.original_filename,
        fileExtension: row.file_extension,
        detectedFormat: row.detected_format,
        extractionStatus: row.extraction_status,
        fileSizeBytes: Number(row.file_size_bytes),
      };
    });
  }

  async markExtractionSuccess(input: {
    jobId: string;
    documentId: string;
    versionId: string;
    userId: string;
    result: ExtractionResult;
    completeJob?: boolean;
  }): Promise<{ skippedDeleted: boolean }> {
    const completeJob = input.completeJob ?? true;
    return withTransaction(this.pool, async (client) => {
      const docCheck = await client.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [input.documentId, input.userId]
      );
      if (docCheck.rows.length === 0 || docCheck.rows[0]!.deleted_at !== null) {
        await client.query(
          `UPDATE processing_jobs
           SET status = 'completed',
               locked_at = NULL,
               locked_by = NULL,
               completed_at = NOW(),
               error_message = 'Skipped persistence because document was deleted.'
           WHERE id = $1 AND user_id = $2`,
          [input.jobId, input.userId]
        );
        return { skippedDeleted: true };
      }

      // Idempotent replacement of extracted units for this specific version only
      await client.query(
        `DELETE FROM document_extracted_units
         WHERE version_id = $1 AND document_id = $2 AND user_id = $3`,
        [input.versionId, input.documentId, input.userId]
      );

      for (let idx = 0; idx < input.result.units.length; idx++) {
        const unit = input.result.units[idx]!;
        await client.query(
          `INSERT INTO document_extracted_units (
             document_id,
             version_id,
             user_id,
             unit_index,
             content_type,
             content,
             source_location,
             source_label,
             section_title,
             tables
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb)`,
          [
            input.documentId,
            input.versionId,
            input.userId,
            idx,
            unit.contentType,
            unit.content,
            JSON.stringify(unit.location),
            unit.sourceLabel,
            unit.sectionTitle ?? null,
            JSON.stringify(unit.tables ?? []),
          ]
        );
      }

      // Preserve existing warnings (like MIME mismatch warning from upload) + extraction warnings
      const existingWarningsRes = await client.query<{ extraction_warnings: string[] }>(
        `SELECT extraction_warnings FROM document_versions WHERE id = $1 AND user_id = $2`,
        [input.versionId, input.userId]
      );
      const rawWarnings = existingWarningsRes.rows[0]?.extraction_warnings;
      const priorWarnings = Array.isArray(rawWarnings) ? rawWarnings : [];
      const mergedWarnings = [...new Set([...priorWarnings, ...input.result.warnings])];

      const mergedMetadata = {
        ...input.result.metadata,
        ocrUsed: input.result.ocrUsed,
        extractedUnitCount: input.result.units.length,
      };

      const nextStage = completeJob ? "processing_pages" : "chunking";

      // Stage 6 completes extraction ('extraction_status = succeeded');
      // version remains is_active = false until Stage 7 chunking & embedding completes cleanly.
      await client.query(
        `UPDATE document_versions
         SET processing_stage = $6,
             extraction_status = 'succeeded',
             page_count = COALESCE($3, page_count),
             extraction_warnings = $4::jsonb,
             extraction_metadata = extraction_metadata || $5::jsonb,
             error_message = NULL,
             processing_completed_at = CASE WHEN $7::boolean THEN NOW() ELSE NULL END
         WHERE id = $1 AND user_id = $2`,
        [
          input.versionId,
          input.userId,
          input.result.pageCount ?? null,
          JSON.stringify(mergedWarnings),
          JSON.stringify(mergedMetadata),
          nextStage,
          completeJob,
        ]
      );

      if (completeJob) {
        await client.query(
          `UPDATE processing_jobs
           SET status = 'completed',
               locked_at = NULL,
               locked_by = NULL,
               completed_at = NOW(),
               error_code = NULL,
               error_message = NULL
           WHERE id = $1 AND user_id = $2`,
          [input.jobId, input.userId]
        );
      }

      return { skippedDeleted: false };
    });
  }

  async markExtractionFailure(input: {
    jobId: string;
    versionId: string;
    userId: string;
    errorCode: string;
    errorMessage: string;
    retryable: boolean;
    unsupported: boolean;
  }): Promise<{ scheduledRetry: boolean }> {
    return withTransaction(this.pool, async (client) => {
      const jobRes = await client.query<{ retry_count: number; max_attempts: number }>(
        `SELECT retry_count, max_attempts FROM processing_jobs WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [input.jobId, input.userId]
      );
      const row = jobRes.rows[0];
      if (!row) {
        return { scheduledRetry: false };
      }

      const nextRetryCount = row.retry_count + 1;
      const canRetry = input.retryable && nextRetryCount < row.max_attempts;

      if (canRetry) {
        const backoffSeconds = Math.min(60, Math.pow(2, nextRetryCount) * 2);
        await client.query(
          `UPDATE processing_jobs
           SET status = 'pending',
               retry_count = $2,
               run_after = NOW() + ($3::int * INTERVAL '1 second'),
               locked_at = NULL,
               locked_by = NULL,
               error_code = $4,
               error_message = $5
           WHERE id = $1`,
          [input.jobId, nextRetryCount, backoffSeconds, input.errorCode, input.errorMessage]
        );

        await client.query(
          `UPDATE document_versions
           SET processing_stage = 'uploaded',
               extraction_status = 'pending',
               error_message = $3
           WHERE id = $1 AND user_id = $2`,
          [input.versionId, input.userId, input.errorMessage]
        );

        return { scheduledRetry: true };
      }

      await client.query(
        `UPDATE processing_jobs
         SET status = 'failed',
             retry_count = $2,
             locked_at = NULL,
             locked_by = NULL,
             completed_at = NOW(),
             error_code = $3,
             error_message = $4
         WHERE id = $1`,
        [input.jobId, nextRetryCount, input.errorCode, input.errorMessage]
      );

      // Failed processing NEVER flips is_active or touches previously active version
      await client.query(
        `UPDATE document_versions
         SET processing_stage = 'failed',
             extraction_status = $3,
             error_message = $4,
             processing_completed_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [
          input.versionId,
          input.userId,
          input.unsupported ? "unsupported" : "failed",
          input.errorMessage,
        ]
      );

      return { scheduledRetry: false };
    });
  }

  async enqueueRetryForLatestVersion(
    userId: string,
    documentId: string,
    versionId?: string
  ): Promise<{ documentId: string; versionId: string; jobId: string }> {
    return withTransaction(this.pool, async (client) => {
      const verRes = await client.query<{
        id: string;
        processing_stage: string;
        extraction_status: string;
      }>(
        `SELECT dv.id, dv.processing_stage, dv.extraction_status
         FROM documents d
         JOIN document_versions dv ON dv.document_id = d.id AND dv.user_id = d.user_id
         WHERE d.id = $1
           AND d.user_id = $2
           AND d.deleted_at IS NULL
           AND ($3::uuid IS NULL OR dv.id = $3::uuid)
         ORDER BY dv.version_number DESC
         LIMIT 1`,
        [documentId, userId, versionId ?? null]
      );
      const latest = verRes.rows[0];
      if (!latest) {
        throw new NotFoundError("Document not found.", "DOCUMENT_NOT_FOUND");
      }

      const activeJobRes = await client.query<{ id: string }>(
        `SELECT id
         FROM processing_jobs
         WHERE version_id = $1 AND user_id = $2 AND status IN ('pending', 'processing')
         LIMIT 1`,
        [latest.id, userId]
      );
      if (activeJobRes.rows[0]) {
        throw new ConflictError(
          "A processing job is already queued or running for this version.",
          "JOB_ALREADY_ACTIVE"
        );
      }

      if (latest.processing_stage !== "failed" && latest.extraction_status !== "failed") {
        throw new BadRequestError(
          "Only failed document versions can be retried.",
          "RETRY_NOT_APPLICABLE"
        );
      }

      try {
        const jobRes = await client.query<{ id: string }>(
          `INSERT INTO processing_jobs (document_id, version_id, user_id, status)
           VALUES ($1, $2, $3, 'pending')
           RETURNING id`,
          [documentId, latest.id, userId]
        );

        await client.query(
          `UPDATE document_versions
           SET processing_stage = CASE WHEN extraction_status = 'succeeded' THEN 'chunking' ELSE 'uploaded' END,
               extraction_status = CASE WHEN extraction_status = 'succeeded' THEN 'succeeded' ELSE 'pending' END,
               embedding_status = 'pending',
               error_message = NULL,
               processing_completed_at = NULL
           WHERE id = $1 AND user_id = $2`,
          [latest.id, userId]
        );

        return {
          documentId,
          versionId: latest.id,
          jobId: jobRes.rows[0]!.id,
        };
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ConflictError(
            "A processing job is already queued or running for this version.",
            "JOB_ALREADY_ACTIVE"
          );
        }
        throw err;
      }
    });
  }

  async listExtractedUnitsForDocument(
    userId: string,
    documentId: string
  ): Promise<{
    documentId: string;
    versionId: string;
    versionNumber: number;
    extractionStatus: "pending" | "processing" | "succeeded" | "failed" | "unsupported";
    units: DocumentExtractedUnit[];
  } | null> {
    const verRes = await this.pool.query<{
      id: string;
      version_number: number;
      extraction_status: "pending" | "processing" | "succeeded" | "failed" | "unsupported";
    }>(
      `SELECT dv.id, dv.version_number, dv.extraction_status
       FROM documents d
       JOIN document_versions dv ON dv.document_id = d.id AND dv.user_id = d.user_id
       WHERE d.id = $1 AND d.user_id = $2 AND d.deleted_at IS NULL
       ORDER BY dv.is_active DESC, dv.version_number DESC
       LIMIT 1`,
      [documentId, userId]
    );
    const ver = verRes.rows[0];
    if (!ver) {
      return null;
    }

    const unitsRes = await this.pool.query<ExtractedUnitRow>(
      `SELECT
         id,
         unit_index,
         content_type,
         content,
         source_location,
         source_label,
         section_title,
         tables,
         created_at
       FROM document_extracted_units
       WHERE version_id = $1 AND document_id = $2 AND user_id = $3
       ORDER BY unit_index ASC`,
      [ver.id, documentId, userId]
    );

    return {
      documentId,
      versionId: ver.id,
      versionNumber: ver.version_number,
      extractionStatus: ver.extraction_status,
      units: unitsRes.rows.map((u) => ({
        id: u.id,
        unitIndex: u.unit_index,
        contentType: u.content_type,
        content: u.content,
        sourceLocation: u.source_location,
        sourceLabel: u.source_label,
        sectionTitle: u.section_title,
        tables: Array.isArray(u.tables) ? u.tables : [],
        createdAt: u.created_at.toISOString(),
      })),
    };
  }
}
