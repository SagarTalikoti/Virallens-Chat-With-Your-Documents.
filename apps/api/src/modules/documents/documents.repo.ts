import type {
  DocumentListItem,
  DocumentListQuery,
  DocumentVersionSummary,
  EmbeddingStatus,
  ExtractionStatus,
  FormatCategory,
  ProcessingStage,
} from "@virallens/shared";
import type { Pool } from "pg";
import { withTransaction } from "../../lib/db.js";
import type { InspectedFileResult } from "../uploads/file-inspector.js";

interface DocumentRow {
  id: string;
  title: string;
  original_filename: string;
  active_version_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface DocumentVersionRow {
  id: string;
  document_id: string;
  version_number: number;
  original_filename: string | null;
  file_extension: string;
  detected_format: string;
  format_category: FormatCategory;
  mime_type: string;
  detected_mime_type: string;
  file_size_bytes: string | number;
  sha256: string;
  page_count: number | null;
  processing_stage: ProcessingStage;
  extraction_status: ExtractionStatus;
  embedding_status?: EmbeddingStatus;
  embedding_provider?: string | null;
  embedding_model?: string | null;
  embedding_dimensions?: number | null;
  chunk_count?: number;
  is_active: boolean;
  error_message: string | null;
  extraction_warnings: string[];
  extraction_metadata: Record<string, unknown>;
  storage_key: string;
  created_at: Date;
  ready_at: Date | null;
  processing_started_at?: Date | null;
  processing_completed_at?: Date | null;
}

function mapVersionRow(row: DocumentVersionRow): DocumentVersionSummary {
  return {
    id: row.id,
    versionNumber: row.version_number,
    originalFilename: row.original_filename ?? null,
    fileExtension: row.file_extension,
    detectedFormat: row.detected_format,
    formatCategory: row.format_category,
    mimeType: row.mime_type,
    detectedMimeType: row.detected_mime_type,
    fileSizeBytes: Number(row.file_size_bytes),
    sha256: row.sha256,
    pageCount: row.page_count,
    processingStage: row.processing_stage,
    extractionStatus: row.extraction_status,
    embeddingStatus: row.embedding_status ?? "pending",
    embeddingProvider: row.embedding_provider ?? null,
    embeddingModel: row.embedding_model ?? null,
    embeddingDimensions: row.embedding_dimensions ?? null,
    chunkCount: row.chunk_count ?? 0,
    isActive: row.is_active,
    errorMessage: row.error_message,
    extractionWarnings: Array.isArray(row.extraction_warnings) ? row.extraction_warnings : [],
    extractionMetadata: row.extraction_metadata ?? {},
    createdAt: row.created_at.toISOString(),
    readyAt: row.ready_at ? row.ready_at.toISOString() : null,
    processingStartedAt: row.processing_started_at ? row.processing_started_at.toISOString() : null,
    processingCompletedAt: row.processing_completed_at
      ? row.processing_completed_at.toISOString()
      : null,
  };
}

export type CreateReplacementResult =
  | { kind: "not_found" }
  | { kind: "deleted" }
  | {
      kind: "created";
      document: DocumentListItem;
      version: DocumentVersionSummary;
      job: { id: string; status: "pending" };
    };

export class DocumentsRepository {
  constructor(private readonly pool: Pool) {}

  async checkDocumentExistsForUser(
    userId: string,
    documentId: string
  ): Promise<"active" | "deleted" | "not_found"> {
    const res = await this.pool.query<{ deleted_at: Date | null }>(
      `SELECT deleted_at
       FROM documents
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [documentId, userId]
    );
    const row = res.rows[0];
    if (!row) return "not_found";
    return row.deleted_at === null ? "active" : "deleted";
  }

  async createDocumentWithInitialVersion(input: {
    userId: string;
    documentId: string;
    versionId: string;
    title: string;
    originalFilename: string;
    storageKey: string;
    inspection: InspectedFileResult;
  }): Promise<{
    document: DocumentListItem;
    job: { id: string; status: "pending" };
  }> {
    return withTransaction(this.pool, async (client) => {
      const docRes = await client.query<DocumentRow>(
        `INSERT INTO documents (id, user_id, title, original_filename)
         VALUES ($1, $2, $3, $4)
         RETURNING id, title, original_filename, active_version_id, created_at, updated_at`,
        [input.documentId, input.userId, input.title, input.originalFilename]
      );
      const doc = docRes.rows[0]!;

      const verRes = await client.query<DocumentVersionRow>(
        `INSERT INTO document_versions (
           id,
           document_id,
           user_id,
           version_number,
           original_filename,
           storage_key,
           mime_type,
           detected_mime_type,
           file_extension,
           detected_format,
           format_category,
           file_size_bytes,
           sha256,
           processing_stage,
           extraction_status,
           is_active,
           extraction_warnings,
           extraction_metadata
         )
         VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'uploaded', 'pending', false, $13::jsonb, $14::jsonb)
         RETURNING *`,
        [
          input.versionId,
          input.documentId,
          input.userId,
          input.originalFilename,
          input.storageKey,
          input.inspection.declaredMimeType,
          input.inspection.detectedMimeType,
          input.inspection.fileExtension,
          input.inspection.detectedFormat,
          input.inspection.formatCategory,
          input.inspection.fileSizeBytes,
          input.inspection.sha256,
          JSON.stringify(input.inspection.warnings),
          JSON.stringify(input.inspection.inspectionMetadata),
        ]
      );
      const ver = verRes.rows[0]!;

      const jobRes = await client.query<{ id: string; status: "pending" }>(
        `INSERT INTO processing_jobs (document_id, version_id, user_id, status)
         VALUES ($1, $2, $3, 'pending')
         RETURNING id, status`,
        [input.documentId, input.versionId, input.userId]
      );
      const job = jobRes.rows[0]!;

      return {
        document: {
          id: doc.id,
          title: doc.title,
          originalFilename: doc.original_filename,
          activeVersionId: doc.active_version_id,
          activeVersion: null,
          versionCount: 1,
          createdAt: doc.created_at.toISOString(),
          updatedAt: doc.updated_at.toISOString(),
          latestVersion: mapVersionRow(ver),
        },
        job,
      };
    });
  }

  /**
   * Atomically allocates the next immutable document version and processing job under FOR UPDATE lock.
   * Preserves existing active_version_id so active retrieval/citations remain uninterrupted until
   * extraction + chunking + embedding succeed for the replacement version.
   */
  async createReplacementVersion(input: {
    userId: string;
    documentId: string;
    versionId: string;
    originalFilename: string;
    storageKey: string;
    inspection: InspectedFileResult;
  }): Promise<CreateReplacementResult> {
    return withTransaction(this.pool, async (client) => {
      const docRes = await client.query<DocumentRow & { deleted_at: Date | null }>(
        `SELECT id, title, original_filename, active_version_id, deleted_at, created_at, updated_at
         FROM documents
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [input.documentId, input.userId]
      );
      const doc = docRes.rows[0];
      if (!doc) {
        return { kind: "not_found" };
      }
      if (doc.deleted_at !== null) {
        return { kind: "deleted" };
      }

      const maxRes = await client.query<{ next_version: number; total_versions: number }>(
        `SELECT
           (COALESCE(MAX(version_number), 0) + 1)::int AS next_version,
           (COUNT(*) + 1)::int AS total_versions
         FROM document_versions
         WHERE document_id = $1 AND user_id = $2`,
        [input.documentId, input.userId]
      );
      const nextVersion = maxRes.rows[0]!.next_version;
      const totalVersions = maxRes.rows[0]!.total_versions;

      const verRes = await client.query<DocumentVersionRow>(
        `INSERT INTO document_versions (
           id,
           document_id,
           user_id,
           version_number,
           original_filename,
           storage_key,
           mime_type,
           detected_mime_type,
           file_extension,
           detected_format,
           format_category,
           file_size_bytes,
           sha256,
           processing_stage,
           extraction_status,
           is_active,
           extraction_warnings,
           extraction_metadata
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'uploaded', 'pending', false, $14::jsonb, $15::jsonb)
         RETURNING *`,
        [
          input.versionId,
          input.documentId,
          input.userId,
          nextVersion,
          input.originalFilename,
          input.storageKey,
          input.inspection.declaredMimeType,
          input.inspection.detectedMimeType,
          input.inspection.fileExtension,
          input.inspection.detectedFormat,
          input.inspection.formatCategory,
          input.inspection.fileSizeBytes,
          input.inspection.sha256,
          JSON.stringify(input.inspection.warnings),
          JSON.stringify(input.inspection.inspectionMetadata),
        ]
      );
      const newVer = mapVersionRow(verRes.rows[0]!);

      const jobRes = await client.query<{ id: string; status: "pending" }>(
        `INSERT INTO processing_jobs (document_id, version_id, user_id, status)
         VALUES ($1, $2, $3, 'pending')
         RETURNING id, status`,
        [input.documentId, input.versionId, input.userId]
      );
      const job = jobRes.rows[0]!;

      let activeVersion: DocumentVersionSummary | null = null;
      if (doc.active_version_id) {
        const activeRes = await client.query<DocumentVersionRow>(
          `SELECT *
           FROM document_versions
           WHERE id = $1 AND document_id = $2 AND user_id = $3
           LIMIT 1`,
          [doc.active_version_id, input.documentId, input.userId]
        );
        if (activeRes.rows[0]) {
          activeVersion = mapVersionRow(activeRes.rows[0]);
        }
      }

      return {
        kind: "created",
        document: {
          id: doc.id,
          title: doc.title,
          originalFilename: doc.original_filename,
          activeVersionId: doc.active_version_id,
          activeVersion,
          versionCount: totalVersions,
          createdAt: doc.created_at.toISOString(),
          updatedAt: doc.updated_at.toISOString(),
          latestVersion: newVer,
        },
        version: newVer,
        job,
      };
    });
  }

  async listDocumentsByUser(userId: string, query: DocumentListQuery): Promise<DocumentListItem[]> {
    const conditions: string[] = ["d.user_id = $1", "d.deleted_at IS NULL"];
    const params: unknown[] = [userId];

    if (query.search) {
      params.push(`%${query.search}%`);
      const idx = params.length;
      conditions.push(`(d.title ILIKE $${idx} OR d.original_filename ILIKE $${idx})`);
    }
    if (query.category) {
      params.push(query.category);
      conditions.push(`lv.format_category = $${params.length}`);
    }
    if (query.stage) {
      params.push(query.stage);
      conditions.push(`lv.processing_stage = $${params.length}`);
    }

    const sql = `
      SELECT
        d.id,
        d.title,
        d.original_filename,
        d.active_version_id,
        d.created_at,
        d.updated_at
      FROM documents d
      JOIN LATERAL (
        SELECT dv.format_category, dv.processing_stage
        FROM document_versions dv
        WHERE dv.document_id = d.id AND dv.user_id = d.user_id
        ORDER BY dv.version_number DESC
        LIMIT 1
      ) lv ON true
      WHERE ${conditions.join(" AND ")}
      ORDER BY d.created_at DESC
    `;

    const docResult = await this.pool.query<DocumentRow>(sql, params);
    if (docResult.rows.length === 0) {
      return [];
    }

    const docIds = docResult.rows.map((d) => d.id);
    const verResult = await this.pool.query<DocumentVersionRow>(
      `SELECT *
       FROM document_versions
       WHERE user_id = $1 AND document_id = ANY($2::uuid[])
       ORDER BY version_number DESC`,
      [userId, docIds]
    );

    const versionsByDoc = new Map<string, DocumentVersionSummary[]>();
    for (const row of verResult.rows) {
      const list = versionsByDoc.get(row.document_id) ?? [];
      list.push(mapVersionRow(row));
      versionsByDoc.set(row.document_id, list);
    }

    const items: DocumentListItem[] = [];
    for (const doc of docResult.rows) {
      const versions = versionsByDoc.get(doc.id) ?? [];
      const latest = versions[0];
      if (!latest) continue;
      const activeVersion = versions.find((v) => v.isActive) ?? null;
      items.push({
        id: doc.id,
        title: doc.title,
        originalFilename: doc.original_filename,
        activeVersionId: doc.active_version_id,
        activeVersion,
        versionCount: versions.length,
        createdAt: doc.created_at.toISOString(),
        updatedAt: doc.updated_at.toISOString(),
        latestVersion: latest,
      });
    }
    return items;
  }

  async findDocumentDetailByUser(
    userId: string,
    documentId: string
  ): Promise<{ document: DocumentListItem; versions: DocumentVersionSummary[] } | null> {
    const docRes = await this.pool.query<DocumentRow>(
      `SELECT id, title, original_filename, active_version_id, created_at, updated_at
       FROM documents
       WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
       LIMIT 1`,
      [documentId, userId]
    );
    const doc = docRes.rows[0];
    if (!doc) {
      return null;
    }

    const verRes = await this.pool.query<DocumentVersionRow>(
      `SELECT *
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2
       ORDER BY version_number DESC`,
      [documentId, userId]
    );
    if (verRes.rows.length === 0) {
      return null;
    }

    const versions = verRes.rows.map(mapVersionRow);
    const activeVersion = versions.find((v) => v.isActive) ?? null;
    return {
      document: {
        id: doc.id,
        title: doc.title,
        originalFilename: doc.original_filename,
        activeVersionId: doc.active_version_id,
        activeVersion,
        versionCount: versions.length,
        createdAt: doc.created_at.toISOString(),
        updatedAt: doc.updated_at.toISOString(),
        latestVersion: versions[0]!,
      },
      versions,
    };
  }

  async findDownloadTargetByUser(
    userId: string,
    documentId: string,
    requestedVersionId?: string
  ): Promise<{
    documentId: string;
    versionId: string;
    originalFilename: string;
    storageKey: string;
    detectedMimeType: string;
    fileSizeBytes: number;
  } | null> {
    const res = await this.pool.query<{
      document_id: string;
      version_id: string;
      original_filename: string;
      storage_key: string;
      detected_mime_type: string;
      file_size_bytes: string | number;
    }>(
      `SELECT
         d.id AS document_id,
         dv.id AS version_id,
         COALESCE(dv.original_filename, d.original_filename) AS original_filename,
         dv.storage_key,
         dv.detected_mime_type,
         dv.file_size_bytes
       FROM documents d
       JOIN document_versions dv
         ON dv.document_id = d.id AND dv.user_id = d.user_id
       WHERE d.id = $1
         AND d.user_id = $2
         AND d.deleted_at IS NULL
         AND ($3::uuid IS NULL OR dv.id = $3::uuid)
       ORDER BY dv.is_active DESC, dv.version_number DESC
       LIMIT 1`,
      [documentId, userId, requestedVersionId ?? null]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      documentId: row.document_id,
      versionId: row.version_id,
      originalFilename: row.original_filename,
      storageKey: row.storage_key,
      detectedMimeType: row.detected_mime_type,
      fileSizeBytes: Number(row.file_size_bytes),
    };
  }
}
