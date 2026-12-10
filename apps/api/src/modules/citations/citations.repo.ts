import type {
  DocumentExtractedUnit,
  DocumentPreviewResponse,
  ExtractionStatus,
  FormatCategory,
  MessageCitationsResponse,
  ProcessingStage,
  SourceLocation,
  VerifiedCitationDetail,
  VerifyCitationRequest,
  VerifyCitationResponse,
} from "@virallens/shared";
import type { Pool } from "pg";
import type { ExtractedTable, ExtractedUnitContentType } from "../ingestion/types.js";

const INLINE_BINARY_FORMATS = new Set(["pdf", "png", "jpeg", "tiff", "webp"]);

interface VerifiedCitationDbRow {
  citation_id: string;
  message_id: string;
  conversation_id: string;
  citation_number: number;
  chunk_id: string;
  document_id: string;
  document_title: string;
  original_filename: string;
  detected_format: string;
  format_category: FormatCategory;
  document_deleted_at: Date | null;
  version_id: string;
  version_number: number;
  is_active: boolean;
  active_version_number: number | null;
  page_number: number;
  source_location: SourceLocation;
  source_label: string;
  excerpt: string;
  chunk_content: string;
  score: number | null;
}

function mapCitationDetail(row: VerifiedCitationDbRow): VerifiedCitationDetail {
  const isDeleted = row.document_deleted_at !== null;
  const isActiveVersion = !isDeleted && row.is_active;

  let versionStatusNote: string | null = null;
  if (isDeleted) {
    versionStatusNote =
      "The source document has been deleted. Showing preserved historical citation excerpt only.";
  } else if (!row.is_active) {
    versionStatusNote = row.active_version_number
      ? `This citation references historical version v${row.version_number}, which was superseded by active version v${row.active_version_number}.`
      : `This citation references inactive version v${row.version_number}.`;
  }

  return {
    citationId: row.citation_id,
    messageId: row.message_id,
    conversationId: row.conversation_id,
    citationNumber: row.citation_number,
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    originalFilename: row.original_filename,
    detectedFormat: row.detected_format,
    formatCategory: row.format_category,
    versionId: row.version_id,
    versionNumber: row.version_number,
    isActiveVersion,
    isDeletedDocument: isDeleted,
    versionStatusNote,
    pageNumber: row.page_number,
    sourceLocation: row.source_location,
    sourceLabel: row.source_label,
    excerpt: row.excerpt,
    chunkContent: row.chunk_content,
    score: row.score,
    verified: true,
  };
}

export class CitationsRepository {
  constructor(private readonly pool: Pool) {}

  async verifyAndGetCitationById(
    userId: string,
    citationId: string
  ): Promise<VerifiedCitationDetail | null> {
    const res = await this.pool.query<VerifiedCitationDbRow>(
      `SELECT
         c.id AS citation_id,
         c.message_id,
         m.conversation_id,
         c.citation_number,
         c.chunk_id,
         c.document_id,
         d.title AS document_title,
         d.original_filename,
         dv.detected_format,
         dv.format_category,
         d.deleted_at AS document_deleted_at,
         c.version_id,
         dv.version_number,
         dv.is_active,
         active_v.version_number AS active_version_number,
         dc.page_number,
         dc.source_location,
         dc.source_label,
         c.excerpt,
         dc.content AS chunk_content,
         c.score
       FROM citations c
       JOIN messages m
         ON m.id = c.message_id AND m.user_id = c.user_id
       JOIN conversations conv
         ON conv.id = m.conversation_id AND conv.user_id = c.user_id
       JOIN document_chunks dc
         ON dc.id = c.chunk_id
        AND dc.version_id = c.version_id
        AND dc.document_id = c.document_id
        AND dc.user_id = c.user_id
       JOIN document_versions dv
         ON dv.id = c.version_id
        AND dv.document_id = c.document_id
        AND dv.user_id = c.user_id
       JOIN documents d
         ON d.id = c.document_id AND d.user_id = c.user_id
       LEFT JOIN document_versions active_v
         ON active_v.id = d.active_version_id AND active_v.user_id = d.user_id
       WHERE c.id = $1 AND c.user_id = $2
       LIMIT 1`,
      [citationId, userId]
    );

    const row = res.rows[0];
    return row ? mapCitationDetail(row) : null;
  }

  async getMessageCitationsForUser(
    userId: string,
    messageId: string
  ): Promise<MessageCitationsResponse | null> {
    const msgRes = await this.pool.query<{ id: string; conversation_id: string }>(
      `SELECT m.id, m.conversation_id
       FROM messages m
       JOIN conversations conv ON conv.id = m.conversation_id AND conv.user_id = m.user_id
       WHERE m.id = $1 AND m.user_id = $2
       LIMIT 1`,
      [messageId, userId]
    );
    const msg = msgRes.rows[0];
    if (!msg) return null;

    const citeRes = await this.pool.query<VerifiedCitationDbRow>(
      `SELECT
         c.id AS citation_id,
         c.message_id,
         m.conversation_id,
         c.citation_number,
         c.chunk_id,
         c.document_id,
         d.title AS document_title,
         d.original_filename,
         dv.detected_format,
         dv.format_category,
         d.deleted_at AS document_deleted_at,
         c.version_id,
         dv.version_number,
         dv.is_active,
         active_v.version_number AS active_version_number,
         dc.page_number,
         dc.source_location,
         dc.source_label,
         c.excerpt,
         dc.content AS chunk_content,
         c.score
       FROM citations c
       JOIN messages m
         ON m.id = c.message_id AND m.user_id = c.user_id
       JOIN document_chunks dc
         ON dc.id = c.chunk_id
        AND dc.version_id = c.version_id
        AND dc.document_id = c.document_id
        AND dc.user_id = c.user_id
       JOIN document_versions dv
         ON dv.id = c.version_id
        AND dv.document_id = c.document_id
        AND dv.user_id = c.user_id
       JOIN documents d
         ON d.id = c.document_id AND d.user_id = c.user_id
       LEFT JOIN document_versions active_v
         ON active_v.id = d.active_version_id AND active_v.user_id = d.user_id
       WHERE c.message_id = $1 AND c.user_id = $2
       ORDER BY c.citation_number ASC`,
      [messageId, userId]
    );

    return {
      messageId: msg.id,
      conversationId: msg.conversation_id,
      citations: citeRes.rows.map(mapCitationDetail),
    };
  }

  async verifyChunkCandidate(
    userId: string,
    input: VerifyCitationRequest
  ): Promise<VerifyCitationResponse> {
    const res = await this.pool.query<{
      chunk_id: string;
      document_id: string;
      document_title: string;
      version_id: string;
      version_number: number;
      is_active: boolean;
      processing_stage: string;
      deleted_at: Date | null;
      page_number: number;
      source_location: SourceLocation;
      source_label: string;
      content: string;
    }>(
      `SELECT
         dc.id AS chunk_id,
         dc.document_id,
         d.title AS document_title,
         dc.version_id,
         dv.version_number,
         dv.is_active,
         dv.processing_stage,
         d.deleted_at,
         dc.page_number,
         dc.source_location,
         dc.source_label,
         dc.content
       FROM document_chunks dc
       JOIN document_versions dv
         ON dv.id = dc.version_id AND dv.document_id = dc.document_id AND dv.user_id = dc.user_id
       JOIN documents d
         ON d.id = dc.document_id AND d.user_id = dc.user_id
       WHERE dc.id = $1 AND dc.user_id = $2
       LIMIT 1`,
      [input.chunkId, userId]
    );

    const row = res.rows[0];
    if (!row) {
      return {
        valid: false,
        chunkId: input.chunkId,
        documentId: null,
        documentTitle: null,
        versionId: null,
        versionNumber: null,
        isActiveVersion: false,
        pageNumber: null,
        sourceLocation: null,
        sourceLabel: null,
        excerpt: null,
        rejectionReason: "Citation chunk was not found for this user.",
      };
    }

    if (input.documentId && row.document_id !== input.documentId) {
      return {
        valid: false,
        chunkId: input.chunkId,
        documentId: row.document_id,
        documentTitle: row.document_title,
        versionId: row.version_id,
        versionNumber: row.version_number,
        isActiveVersion: row.is_active,
        pageNumber: null,
        sourceLocation: null,
        sourceLabel: null,
        excerpt: null,
        rejectionReason: "Citation documentId does not match the authoritative chunk owner.",
      };
    }

    if (input.versionId && row.version_id !== input.versionId) {
      return {
        valid: false,
        chunkId: input.chunkId,
        documentId: row.document_id,
        documentTitle: row.document_title,
        versionId: row.version_id,
        versionNumber: row.version_number,
        isActiveVersion: row.is_active,
        pageNumber: null,
        sourceLocation: null,
        sourceLabel: null,
        excerpt: null,
        rejectionReason: "Citation versionId does not match the stored chunk version.",
      };
    }

    if (row.deleted_at !== null) {
      return {
        valid: false,
        chunkId: input.chunkId,
        documentId: row.document_id,
        documentTitle: row.document_title,
        versionId: row.version_id,
        versionNumber: row.version_number,
        isActiveVersion: false,
        pageNumber: row.page_number,
        sourceLocation: row.source_location,
        sourceLabel: row.source_label,
        excerpt: null,
        rejectionReason: "Cited document has been deleted.",
      };
    }

    if (input.requireActiveVersion && (!row.is_active || row.processing_stage !== "ready")) {
      return {
        valid: false,
        chunkId: input.chunkId,
        documentId: row.document_id,
        documentTitle: row.document_title,
        versionId: row.version_id,
        versionNumber: row.version_number,
        isActiveVersion: false,
        pageNumber: row.page_number,
        sourceLocation: row.source_location,
        sourceLabel: row.source_label,
        excerpt: null,
        rejectionReason: "Cited document version is not active.",
      };
    }

    return {
      valid: true,
      chunkId: row.chunk_id,
      documentId: row.document_id,
      documentTitle: row.document_title,
      versionId: row.version_id,
      versionNumber: row.version_number,
      isActiveVersion: row.is_active,
      pageNumber: row.page_number,
      sourceLocation: row.source_location,
      sourceLabel: row.source_label,
      excerpt: row.content.slice(0, 280),
      rejectionReason: null,
    };
  }

  async getDocumentPreview(
    userId: string,
    documentId: string,
    requestedVersionId?: string
  ): Promise<DocumentPreviewResponse | null> {
    const verRes = await this.pool.query<{
      document_id: string;
      version_id: string;
      version_number: number;
      is_active: boolean;
      active_version_number: number | null;
      title: string;
      original_filename: string;
      detected_format: string;
      format_category: FormatCategory;
      detected_mime_type: string;
      page_count: number | null;
      processing_stage: ProcessingStage;
      extraction_status: ExtractionStatus;
      extraction_warnings: string[];
    }>(
      `SELECT
         d.id AS document_id,
         dv.id AS version_id,
         dv.version_number,
         dv.is_active,
         active_v.version_number AS active_version_number,
         d.title,
         d.original_filename,
         dv.detected_format,
         dv.format_category,
         dv.detected_mime_type,
         dv.page_count,
         dv.processing_stage,
         dv.extraction_status,
         dv.extraction_warnings
       FROM documents d
       JOIN document_versions dv
         ON dv.document_id = d.id AND dv.user_id = d.user_id
       LEFT JOIN document_versions active_v
         ON active_v.id = d.active_version_id AND active_v.user_id = d.user_id
       WHERE d.id = $1
         AND d.user_id = $2
         AND d.deleted_at IS NULL
         AND ($3::uuid IS NULL OR dv.id = $3::uuid)
       ORDER BY dv.is_active DESC, dv.version_number DESC
       LIMIT 1`,
      [documentId, userId, requestedVersionId ?? null]
    );

    const ver = verRes.rows[0];
    if (!ver) return null;

    const unitRes = await this.pool.query<{
      id: string;
      unit_index: number;
      content_type: ExtractedUnitContentType;
      content: string;
      source_location: SourceLocation;
      source_label: string;
      section_title: string | null;
      tables: ExtractedTable[];
      created_at: Date;
    }>(
      `SELECT id, unit_index, content_type, content, source_location, source_label, section_title, tables, created_at
       FROM document_extracted_units
       WHERE version_id = $1 AND document_id = $2 AND user_id = $3
       ORDER BY unit_index ASC`,
      [ver.version_id, ver.document_id, userId]
    );

    const units: DocumentExtractedUnit[] = unitRes.rows.map((u) => ({
      id: u.id,
      unitIndex: u.unit_index,
      contentType: u.content_type,
      content: u.content,
      sourceLocation: u.source_location,
      sourceLabel: u.source_label,
      sectionTitle: u.section_title,
      tables: Array.isArray(u.tables) ? u.tables : [],
      createdAt: u.created_at.toISOString(),
    }));

    return {
      documentId: ver.document_id,
      versionId: ver.version_id,
      versionNumber: ver.version_number,
      isActiveVersion: ver.is_active,
      activeVersionNumber: ver.active_version_number,
      title: ver.title,
      originalFilename: ver.original_filename,
      detectedFormat: ver.detected_format,
      formatCategory: ver.format_category,
      detectedMimeType: ver.detected_mime_type,
      pageCount: ver.page_count,
      processingStage: ver.processing_stage,
      extractionStatus: ver.extraction_status,
      extractionWarnings: Array.isArray(ver.extraction_warnings) ? ver.extraction_warnings : [],
      hasBinaryStream: INLINE_BINARY_FORMATS.has(ver.detected_format),
      units,
      totalUnits: units.length,
    };
  }

  async findVersionStreamTarget(
    userId: string,
    documentId: string,
    requestedVersionId?: string
  ): Promise<{
    documentId: string;
    versionId: string;
    versionNumber: number;
    isActiveVersion: boolean;
    originalFilename: string;
    storageKey: string;
    detectedFormat: string;
    detectedMimeType: string;
    fileSizeBytes: number;
  } | null> {
    const res = await this.pool.query<{
      document_id: string;
      version_id: string;
      version_number: number;
      is_active: boolean;
      original_filename: string;
      storage_key: string;
      detected_format: string;
      detected_mime_type: string;
      file_size_bytes: string | number;
    }>(
      `SELECT
         d.id AS document_id,
         dv.id AS version_id,
         dv.version_number,
         dv.is_active,
         d.original_filename,
         dv.storage_key,
         dv.detected_format,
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
    if (!row) return null;
    return {
      documentId: row.document_id,
      versionId: row.version_id,
      versionNumber: row.version_number,
      isActiveVersion: row.is_active,
      originalFilename: row.original_filename,
      storageKey: row.storage_key,
      detectedFormat: row.detected_format,
      detectedMimeType: row.detected_mime_type,
      fileSizeBytes: Number(row.file_size_bytes),
    };
  }
}
