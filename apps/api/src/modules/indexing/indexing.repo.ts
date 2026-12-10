import type {
  ChunkEmbeddingStatus,
  DocumentChunkSummary,
  EmbeddingStatus,
  FormatCategory,
  SourceLocation,
} from "@virallens/shared";
import type { Pool } from "pg";
import { withTransaction } from "../../lib/db.js";
import type { ChunkUnitInput, GeneratedChunk } from "../chunking/chunker.service.js";
import { formatVectorForPg } from "../embeddings/embedding-utils.js";
import type { ExtractedTable, ExtractedUnitContentType } from "../ingestion/types.js";

export interface VersionUnitsContext {
  documentId: string;
  versionId: string;
  userId: string;
  detectedFormat: string;
  formatCategory: FormatCategory;
  pageCount: number | null;
  units: ChunkUnitInput[];
}

export interface PendingChunkRow {
  id: string;
  chunkIndex: number;
  content: string;
  contentHash: string;
}

export interface PersistedChunkRow {
  id: string;
  chunk_index: number;
  content_hash: string;
  embedding_status: ChunkEmbeddingStatus;
  embedding_provider: string | null;
  embedding_model: string | null;
  embedding_dimensions: number | null;
}

interface ExtractedUnitDbRow {
  unit_index: number;
  content_type: ExtractedUnitContentType;
  content: string;
  source_location: SourceLocation;
  source_label: string;
  section_title: string | null;
  tables: ExtractedTable[];
}

export class IndexingRepository {
  constructor(private readonly pool: Pool) {}

  async getVectorColumnDimension(): Promise<number | null> {
    const res = await this.pool.query<{ col_type: string }>(
      `SELECT format_type(a.atttypid, a.atttypmod) AS col_type
       FROM pg_attribute a
       WHERE a.attrelid = 'document_chunks'::regclass
         AND a.attname = 'embedding'
         AND NOT a.attisdropped`
    );
    const colType = res.rows[0]?.col_type;
    if (!colType) return null;
    const match = /^vector\((\d+)\)$/.exec(colType);
    return match?.[1] ? Number(match[1]) : null;
  }

  async loadExtractedUnitsForVersion(
    userId: string,
    versionId: string
  ): Promise<VersionUnitsContext | null> {
    const verRes = await this.pool.query<{
      id: string;
      document_id: string;
      user_id: string;
      detected_format: string;
      format_category: FormatCategory;
      page_count: number | null;
    }>(
      `SELECT dv.id, dv.document_id, dv.user_id, dv.detected_format, dv.format_category, dv.page_count
       FROM document_versions dv
       JOIN documents d ON d.id = dv.document_id AND d.user_id = dv.user_id
       WHERE dv.id = $1 AND dv.user_id = $2 AND d.deleted_at IS NULL
       LIMIT 1`,
      [versionId, userId]
    );
    const ver = verRes.rows[0];
    if (!ver) return null;

    const unitRes = await this.pool.query<ExtractedUnitDbRow>(
      `SELECT unit_index, content_type, content, source_location, source_label, section_title, tables
       FROM document_extracted_units
       WHERE version_id = $1 AND document_id = $2 AND user_id = $3
       ORDER BY unit_index ASC`,
      [versionId, ver.document_id, userId]
    );

    return {
      documentId: ver.document_id,
      versionId: ver.id,
      userId: ver.user_id,
      detectedFormat: ver.detected_format,
      formatCategory: ver.format_category,
      pageCount: ver.page_count,
      units: unitRes.rows.map((r) => ({
        unitIndex: r.unit_index,
        contentType: r.content_type,
        content: r.content,
        sourceLocation: r.source_location,
        sourceLabel: r.source_label,
        sectionTitle: r.section_title,
        tables: Array.isArray(r.tables) ? r.tables : [],
      })),
    };
  }

  async markVersionIndexingStage(
    userId: string,
    versionId: string,
    stage: "chunking" | "generating_embeddings" | "indexing"
  ): Promise<void> {
    await this.pool.query(
      `UPDATE document_versions
       SET processing_stage = $3,
           embedding_status = 'processing',
           error_message = NULL
       WHERE id = $1 AND user_id = $2`,
      [versionId, userId, stage]
    );
  }

  /**
   * Idempotently reconciles generated chunks for a specific version.
   * Reuses already-completed embeddings if chunk hashes AND embedding model/dimensions match,
   * and replaces all chunks cleanly if content or embedding model changed (never mixing incompatible models).
   */
  async upsertChunksIdempotently(input: {
    userId: string;
    documentId: string;
    versionId: string;
    chunks: readonly GeneratedChunk[];
    embeddingMeta: {
      provider: string;
      model: string;
      dimensions: number;
    };
  }): Promise<{
    pendingChunks: PendingChunkRow[];
    reusedCompletedCount: number;
    totalChunks: number;
  }> {
    return withTransaction(this.pool, async (client) => {
      const docCheck = await client.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM documents WHERE id = $1 AND user_id = $2 FOR SHARE`,
        [input.documentId, input.userId]
      );
      if (docCheck.rows.length === 0 || docCheck.rows[0]!.deleted_at !== null) {
        return { pendingChunks: [], reusedCompletedCount: 0, totalChunks: 0 };
      }

      const existingRes = await client.query<PersistedChunkRow>(
        `SELECT id, chunk_index, content_hash, embedding_status, embedding_provider, embedding_model, embedding_dimensions
         FROM document_chunks
         WHERE version_id = $1 AND document_id = $2 AND user_id = $3
         ORDER BY chunk_index ASC
         FOR UPDATE`,
        [input.versionId, input.documentId, input.userId]
      );

      const existing = existingRes.rows;
      const sameSequence =
        existing.length === input.chunks.length &&
        existing.every((row, idx) => {
          const chunk = input.chunks[idx]!;
          const compatibleModel =
            row.embedding_status !== "completed" ||
            (row.embedding_provider === input.embeddingMeta.provider &&
              row.embedding_model === input.embeddingMeta.model &&
              row.embedding_dimensions === input.embeddingMeta.dimensions);
          return (
            row.chunk_index === chunk.chunkIndex &&
            row.content_hash === chunk.contentHash &&
            compatibleModel
          );
        });

      await client.query(
        `UPDATE document_versions
         SET chunk_count = $3,
             embedding_provider = $4,
             embedding_model = $5,
             embedding_dimensions = $6
         WHERE id = $1 AND user_id = $2`,
        [
          input.versionId,
          input.userId,
          input.chunks.length,
          input.embeddingMeta.provider,
          input.embeddingMeta.model,
          input.embeddingMeta.dimensions,
        ]
      );

      if (sameSequence) {
        const pending: PendingChunkRow[] = [];
        let completedCount = 0;

        for (let idx = 0; idx < existing.length; idx++) {
          const row = existing[idx]!;
          const chunk = input.chunks[idx]!;
          if (row.embedding_status === "completed") {
            completedCount += 1;
          } else {
            if (row.embedding_status === "failed") {
              await client.query(
                `UPDATE document_chunks
                 SET embedding_status = 'pending',
                     embedding_error = NULL
                 WHERE id = $1 AND version_id = $2 AND user_id = $3`,
                [row.id, input.versionId, input.userId]
              );
            }
            pending.push({
              id: row.id,
              chunkIndex: chunk.chunkIndex,
              content: chunk.content,
              contentHash: chunk.contentHash,
            });
          }
        }

        return {
          pendingChunks: pending,
          reusedCompletedCount: completedCount,
          totalChunks: input.chunks.length,
        };
      }

      // Fresh replacement for this immutable version
      await client.query(
        `DELETE FROM document_chunks
         WHERE version_id = $1 AND document_id = $2 AND user_id = $3`,
        [input.versionId, input.documentId, input.userId]
      );

      const inserted: PendingChunkRow[] = [];
      for (const chunk of input.chunks) {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO document_chunks (
             document_id,
             version_id,
             user_id,
             chunk_index,
             page_number,
             section_title,
             content,
             content_hash,
             token_count,
             metadata,
             source_location,
             source_label,
             embedding_status,
             embedding_provider,
             embedding_model,
             embedding_dimensions
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, 'pending', $13, $14, $15)
           RETURNING id`,
          [
            input.documentId,
            input.versionId,
            input.userId,
            chunk.chunkIndex,
            chunk.pageNumber,
            chunk.sectionTitle,
            chunk.content,
            chunk.contentHash,
            chunk.tokenCount,
            JSON.stringify(chunk.metadata),
            JSON.stringify(chunk.sourceLocation),
            chunk.sourceLabel,
            input.embeddingMeta.provider,
            input.embeddingMeta.model,
            input.embeddingMeta.dimensions,
          ]
        );
        inserted.push({
          id: ins.rows[0]!.id,
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
          contentHash: chunk.contentHash,
        });
      }

      return {
        pendingChunks: inserted,
        reusedCompletedCount: 0,
        totalChunks: input.chunks.length,
      };
    });
  }

  async saveBatchEmbeddingsSuccess(input: {
    userId: string;
    versionId: string;
    items: readonly { chunkId: string; vector: readonly number[] }[];
    provider: string;
    model: string;
    dimensions: number;
  }): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      for (const item of input.items) {
        const vectorLiteral = formatVectorForPg(item.vector, input.dimensions);
        await client.query(
          `UPDATE document_chunks
           SET embedding = $4::vector,
               embedding_status = 'completed',
               embedding_provider = $5,
               embedding_model = $6,
               embedding_dimensions = $7,
               embedding_error = NULL,
               embedded_at = NOW()
           WHERE id = $1 AND version_id = $2 AND user_id = $3`,
          [
            item.chunkId,
            input.versionId,
            input.userId,
            vectorLiteral,
            input.provider,
            input.model,
            input.dimensions,
          ]
        );
      }
    });
  }

  async markBatchEmbeddingsFailed(input: {
    userId: string;
    versionId: string;
    chunkIds: readonly string[];
    errorMessage: string;
  }): Promise<void> {
    if (input.chunkIds.length === 0) return;
    await this.pool.query(
      `UPDATE document_chunks
       SET embedding_status = 'failed',
           embedding_error = $4
       WHERE version_id = $1 AND user_id = $2 AND id = ANY($3::uuid[])`,
      [input.versionId, input.userId, [...input.chunkIds], input.errorMessage.slice(0, 500)]
    );
  }

  async verifyAndActivateVersion(input: {
    jobId: string;
    userId: string;
    documentId: string;
    versionId: string;
    expectedChunkCount: number;
    embeddingMeta: {
      provider: string;
      model: string;
      dimensions: number;
    };
  }): Promise<{ activated: boolean }> {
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
               error_message = 'Skipped version activation because document was deleted.'
           WHERE id = $1 AND user_id = $2`,
          [input.jobId, input.userId]
        );
        return { activated: false };
      }

      const verifyRes = await client.query<{ total: number; ready_count: number }>(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (
             WHERE embedding_status = 'completed'
               AND embedding IS NOT NULL
               AND embedding_provider = $3
               AND embedding_model = $4
               AND embedding_dimensions = $5
           )::int AS ready_count
         FROM document_chunks
         WHERE version_id = $1 AND document_id = $2 AND user_id = $6`,
        [
          input.versionId,
          input.documentId,
          input.embeddingMeta.provider,
          input.embeddingMeta.model,
          input.embeddingMeta.dimensions,
          input.userId,
        ]
      );
      const stats = verifyRes.rows[0]!;
      if (
        stats.total === 0 ||
        stats.total !== input.expectedChunkCount ||
        stats.ready_count !== stats.total
      ) {
        throw new Error(
          `Chunk verification failed for version ${input.versionId}: ready ${stats.ready_count}/${stats.total} (expected ${input.expectedChunkCount}).`
        );
      }

      const versionMetaRes = await client.query<{
        version_number: number;
        original_filename: string | null;
      }>(
        `SELECT version_number, original_filename
         FROM document_versions
         WHERE id = $1 AND document_id = $2 AND user_id = $3
         FOR UPDATE`,
        [input.versionId, input.documentId, input.userId]
      );
      const targetVersion = versionMetaRes.rows[0];
      if (!targetVersion) {
        return { activated: false };
      }

      const currentActiveRes = await client.query<{ id: string; version_number: number }>(
        `SELECT id, version_number
         FROM document_versions
         WHERE document_id = $1 AND user_id = $2 AND is_active = true
         LIMIT 1`,
        [input.documentId, input.userId]
      );
      const currentActive = currentActiveRes.rows[0];
      if (
        currentActive &&
        currentActive.id !== input.versionId &&
        currentActive.version_number > targetVersion.version_number
      ) {
        // Newer version is already active; preserve ready state on this older version without demoting active version
        await client.query(
          `UPDATE document_versions
           SET processing_stage = 'ready',
               embedding_status = 'succeeded',
               is_active = false,
               ready_at = COALESCE(ready_at, NOW()),
               processing_completed_at = NOW(),
               error_message = NULL,
               chunk_count = $4,
               embedding_provider = $5,
               embedding_model = $6,
               embedding_dimensions = $7
           WHERE id = $1 AND document_id = $2 AND user_id = $3`,
          [
            input.versionId,
            input.documentId,
            input.userId,
            stats.total,
            input.embeddingMeta.provider,
            input.embeddingMeta.model,
            input.embeddingMeta.dimensions,
          ]
        );

        await client.query(
          `UPDATE processing_jobs
           SET status = 'completed',
               locked_at = NULL,
               locked_by = NULL,
               completed_at = NOW(),
               error_code = NULL,
               error_message = 'Completed after newer version became active; kept in history.'
           WHERE id = $1 AND user_id = $2`,
          [input.jobId, input.userId]
        );

        return { activated: false };
      }

      // Atomically swap active version only after all embeddings succeed
      await client.query(
        `UPDATE document_versions
         SET is_active = false
         WHERE document_id = $1 AND user_id = $2 AND is_active = true AND id <> $3`,
        [input.documentId, input.userId, input.versionId]
      );

      await client.query(
        `UPDATE document_versions
         SET processing_stage = 'ready',
             embedding_status = 'succeeded',
             is_active = true,
             ready_at = COALESCE(ready_at, NOW()),
             processing_completed_at = NOW(),
             error_message = NULL,
             chunk_count = $4,
             embedding_provider = $5,
             embedding_model = $6,
             embedding_dimensions = $7
         WHERE id = $1 AND document_id = $2 AND user_id = $3`,
        [
          input.versionId,
          input.documentId,
          input.userId,
          stats.total,
          input.embeddingMeta.provider,
          input.embeddingMeta.model,
          input.embeddingMeta.dimensions,
        ]
      );

      await client.query(
        `UPDATE documents
         SET active_version_id = $1,
             original_filename = COALESCE($4, original_filename)
         WHERE id = $2 AND user_id = $3`,
        [input.versionId, input.documentId, input.userId, targetVersion.original_filename]
      );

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

      return { activated: true };
    });
  }

  async markIndexingFailure(input: {
    jobId: string;
    versionId: string;
    userId: string;
    errorCode: string;
    errorMessage: string;
    retryable: boolean;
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
           SET processing_stage = 'chunking',
               embedding_status = 'pending',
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

      // Failed indexing NEVER deactivates a previously active version and preserves extraction_status = 'succeeded'
      await client.query(
        `UPDATE document_versions
         SET processing_stage = 'failed',
             embedding_status = 'failed',
             error_message = $3,
             processing_completed_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [input.versionId, input.userId, input.errorMessage]
      );

      return { scheduledRetry: false };
    });
  }

  async listChunksForDocument(
    userId: string,
    documentId: string
  ): Promise<{
    documentId: string;
    versionId: string;
    versionNumber: number;
    embeddingStatus: EmbeddingStatus;
    chunks: DocumentChunkSummary[];
  } | null> {
    const verRes = await this.pool.query<{
      id: string;
      version_number: number;
      embedding_status: EmbeddingStatus;
    }>(
      `SELECT dv.id, dv.version_number, dv.embedding_status
       FROM documents d
       JOIN document_versions dv ON dv.document_id = d.id AND dv.user_id = d.user_id
       WHERE d.id = $1 AND d.user_id = $2 AND d.deleted_at IS NULL
       ORDER BY dv.is_active DESC, dv.version_number DESC
       LIMIT 1`,
      [documentId, userId]
    );
    const ver = verRes.rows[0];
    if (!ver) return null;

    const chunkRes = await this.pool.query<{
      id: string;
      chunk_index: number;
      page_number: number;
      section_title: string | null;
      content: string;
      content_hash: string;
      token_count: number;
      embedding_status: ChunkEmbeddingStatus;
      embedding_provider: string | null;
      embedding_model: string | null;
      embedding_dimensions: number | null;
      source_location: SourceLocation;
      source_label: string;
      metadata: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT id, chunk_index, page_number, section_title, content, content_hash, token_count,
              embedding_status, embedding_provider, embedding_model, embedding_dimensions,
              source_location, source_label, metadata, created_at
       FROM document_chunks
       WHERE version_id = $1 AND document_id = $2 AND user_id = $3
       ORDER BY chunk_index ASC`,
      [ver.id, documentId, userId]
    );

    return {
      documentId,
      versionId: ver.id,
      versionNumber: ver.version_number,
      embeddingStatus: ver.embedding_status,
      chunks: chunkRes.rows.map((r) => ({
        id: r.id,
        chunkIndex: r.chunk_index,
        pageNumber: r.page_number,
        sectionTitle: r.section_title,
        content: r.content,
        contentHash: r.content_hash,
        tokenCount: r.token_count,
        embeddingStatus: r.embedding_status,
        embeddingProvider: r.embedding_provider,
        embeddingModel: r.embedding_model,
        embeddingDimensions: r.embedding_dimensions,
        sourceLocation: r.source_location,
        sourceLabel: r.source_label,
        metadata: r.metadata ?? {},
        createdAt: r.created_at.toISOString(),
      })),
    };
  }
}
