import type { SourceLocation } from "@virallens/shared";
import type { Pool } from "pg";
import { withTransaction } from "../../lib/db.js";
import type { RawHybridCandidate } from "./retrieval.types.js";

export interface OwnedDocumentsInspection {
  allRequestedExist: boolean;
  authorizedDocumentIds: string[] | null;
  readyDocumentCount: number;
  nonReadyDocuments: Array<{
    id: string;
    title: string;
    processingStage: string;
    extractionStatus: string;
    embeddingStatus: string;
  }>;
}

interface HybridDbRow {
  chunk_id: string;
  document_id: string;
  document_title: string;
  original_filename: string;
  version_id: string;
  version_number: number;
  chunk_index: number;
  page_number: number;
  section_title: string | null;
  content: string;
  content_hash: string;
  source_location: SourceLocation;
  source_label: string;
  vector_similarity: number | null;
  lexical_score: number | null;
  vector_rank: string | number | null;
  lexical_rank: string | number | null;
  rrf_score: number | string;
}

export class RetrievalRepository {
  constructor(private readonly pool: Pool) {}

  async verifyOwnedDocuments(
    userId: string,
    documentIds?: readonly string[]
  ): Promise<OwnedDocumentsInspection> {
    const requestedUnique =
      documentIds && documentIds.length > 0 ? [...new Set(documentIds)] : null;

    const docsRes = await this.pool.query<{
      id: string;
      title: string;
      processing_stage: string | null;
      extraction_status: string | null;
      embedding_status: string | null;
      has_ready_active: boolean;
    }>(
      `SELECT
         d.id,
         d.title,
         COALESCE(active_v.processing_stage, latest_v.processing_stage) AS processing_stage,
         COALESCE(active_v.extraction_status, latest_v.extraction_status) AS extraction_status,
         COALESCE(active_v.embedding_status, latest_v.embedding_status) AS embedding_status,
         (active_v.id IS NOT NULL) AS has_ready_active
       FROM documents d
       LEFT JOIN document_versions active_v
         ON active_v.document_id = d.id
         AND active_v.user_id = d.user_id
         AND active_v.is_active = true
         AND active_v.processing_stage = 'ready'
         AND active_v.embedding_status = 'succeeded'
       LEFT JOIN LATERAL (
         SELECT processing_stage, extraction_status, embedding_status
         FROM document_versions dv2
         WHERE dv2.document_id = d.id AND dv2.user_id = d.user_id
         ORDER BY dv2.version_number DESC
         LIMIT 1
       ) latest_v ON true
       WHERE d.user_id = $1
         AND d.deleted_at IS NULL
         AND ($2::uuid[] IS NULL OR d.id = ANY($2::uuid[]))`,
      [userId, requestedUnique]
    );

    if (requestedUnique && docsRes.rows.length !== requestedUnique.length) {
      return {
        allRequestedExist: false,
        authorizedDocumentIds: null,
        readyDocumentCount: 0,
        nonReadyDocuments: [],
      };
    }

    const readyCount = docsRes.rows.filter((r) => r.has_ready_active).length;
    const nonReady = docsRes.rows
      .filter((r) => !r.has_ready_active)
      .map((r) => ({
        id: r.id,
        title: r.title,
        processingStage: r.processing_stage ?? "uploaded",
        extractionStatus: r.extraction_status ?? "pending",
        embeddingStatus: r.embedding_status ?? "pending",
      }));

    return {
      allRequestedExist: true,
      authorizedDocumentIds: requestedUnique,
      readyDocumentCount: readyCount,
      nonReadyDocuments: nonReady,
    };
  }

  async searchHybridChunks(input: {
    userId: string;
    queryVectorLiteral: string | null;
    queryText: string;
    fallbackOrTsQuery: string | null;
    documentIds: readonly string[] | null;
    vectorLimit: number;
    lexicalLimit: number;
    rrfK: number;
  }): Promise<RawHybridCandidate[]> {
    const docFilter =
      input.documentIds && input.documentIds.length > 0 ? [...input.documentIds] : null;
    const hasVector = Boolean(input.queryVectorLiteral);

    return withTransaction(this.pool, async (client) => {
      // Improve pgvector HNSW filtered scan recall in multi-tenant tables
      await client.query(`SET TRANSACTION READ ONLY`);
      await client.query(`SET LOCAL hnsw.ef_search = 100`);

      const sql = `
        WITH vector_hits AS (
          SELECT
            dc.id AS chunk_id,
            1.0 - (dc.embedding <=> $2::vector) AS vector_similarity,
            ROW_NUMBER() OVER (ORDER BY dc.embedding <=> $2::vector ASC) AS v_rank
          FROM document_chunks dc
          JOIN document_versions dv
            ON dv.id = dc.version_id AND dv.document_id = dc.document_id AND dv.user_id = dc.user_id
          JOIN documents d
            ON d.id = dc.document_id AND d.user_id = dc.user_id
          WHERE $8::boolean = true
            AND dc.user_id = $1
            AND dv.is_active = true
            AND dv.processing_stage = 'ready'
            AND dv.embedding_status = 'succeeded'
            AND dc.embedding_status = 'completed'
            AND dc.embedding IS NOT NULL
            AND d.deleted_at IS NULL
            AND ($5::uuid[] IS NULL OR dc.document_id = ANY($5::uuid[]))
          ORDER BY dc.embedding <=> $2::vector ASC
          LIMIT $6::int
        ),
        lexical_scored AS (
          SELECT
            dc.id AS chunk_id,
            GREATEST(
              CASE
                WHEN dc.tsv @@ websearch_to_tsquery('english', $3)
                  THEN ts_rank_cd(dc.tsv, websearch_to_tsquery('english', $3)) * 2.0
                ELSE 0.0
              END,
              CASE
                WHEN $4::text IS NOT NULL AND dc.tsv @@ to_tsquery('english', $4)
                  THEN ts_rank_cd(dc.tsv, to_tsquery('english', $4))
                ELSE 0.0
              END
            ) AS lex_score
          FROM document_chunks dc
          JOIN document_versions dv
            ON dv.id = dc.version_id AND dv.document_id = dc.document_id AND dv.user_id = dc.user_id
          JOIN documents d
            ON d.id = dc.document_id AND d.user_id = dc.user_id
          WHERE dc.user_id = $1
            AND dv.is_active = true
            AND dv.processing_stage = 'ready'
            AND dv.embedding_status = 'succeeded'
            AND dc.embedding_status = 'completed'
            AND d.deleted_at IS NULL
            AND ($5::uuid[] IS NULL OR dc.document_id = ANY($5::uuid[]))
            AND (
              dc.tsv @@ websearch_to_tsquery('english', $3)
              OR ($4::text IS NOT NULL AND dc.tsv @@ to_tsquery('english', $4))
            )
        ),
        lexical_hits AS (
          SELECT
            chunk_id,
            lex_score,
            ROW_NUMBER() OVER (ORDER BY lex_score DESC) AS l_rank
          FROM lexical_scored
          WHERE lex_score > 0
          ORDER BY lex_score DESC
          LIMIT $7::int
        ),
        fused AS (
          SELECT
            COALESCE(v.chunk_id, l.chunk_id) AS chunk_id,
            v.v_rank,
            l.l_rank,
            l.lex_score,
            (
              COALESCE(1.0 / ($9::int + v.v_rank), 0.0) +
              COALESCE(1.0 / ($9::int + l.l_rank), 0.0)
            ) AS rrf_score
          FROM vector_hits v
          FULL OUTER JOIN lexical_hits l ON v.chunk_id = l.chunk_id
        )
        SELECT
          dc.id AS chunk_id,
          dc.document_id,
          d.title AS document_title,
          d.original_filename,
          dc.version_id,
          dv.version_number,
          dc.chunk_index,
          dc.page_number,
          dc.section_title,
          dc.content,
          dc.content_hash,
          dc.source_location,
          dc.source_label,
          CASE
            WHEN $8::boolean = true AND dc.embedding IS NOT NULL
              THEN (1.0 - (dc.embedding <=> $2::vector))::double precision
            ELSE NULL
          END AS vector_similarity,
          f.lex_score AS lexical_score,
          f.v_rank AS vector_rank,
          f.l_rank AS lexical_rank,
          f.rrf_score
        FROM fused f
        JOIN document_chunks dc ON dc.id = f.chunk_id
        JOIN document_versions dv
          ON dv.id = dc.version_id AND dv.document_id = dc.document_id AND dv.user_id = dc.user_id
        JOIN documents d
          ON d.id = dc.document_id AND d.user_id = dc.user_id
        WHERE dc.user_id = $1
          AND dv.is_active = true
          AND dv.processing_stage = 'ready'
          AND d.deleted_at IS NULL
        ORDER BY f.rrf_score DESC, vector_similarity DESC NULLS LAST, dc.chunk_index ASC
      `;

      const res = await client.query<HybridDbRow>(sql, [
        input.userId,
        input.queryVectorLiteral,
        input.queryText,
        input.fallbackOrTsQuery,
        docFilter,
        input.vectorLimit,
        input.lexicalLimit,
        hasVector,
        input.rrfK,
      ]);

      return res.rows.map((r) => ({
        chunkId: r.chunk_id,
        documentId: r.document_id,
        documentTitle: r.document_title,
        originalFilename: r.original_filename,
        versionId: r.version_id,
        versionNumber: r.version_number,
        chunkIndex: r.chunk_index,
        pageNumber: r.page_number,
        sectionTitle: r.section_title,
        content: r.content,
        contentHash: r.content_hash,
        sourceLocation: r.source_location,
        sourceLabel: r.source_label,
        vectorSimilarity: r.vector_similarity !== null ? Number(r.vector_similarity) : null,
        lexicalScore: r.lexical_score !== null ? Number(r.lexical_score) : null,
        vectorRank: r.vector_rank !== null ? Number(r.vector_rank) : null,
        lexicalRank: r.lexical_rank !== null ? Number(r.lexical_rank) : null,
        rrfScore: Number(r.rrf_score),
      }));
    });
  }

  /**
   * Loads brief surrounding context from immediately adjacent chunks (chunk_index - 1 / + 1)
   * on the exact same document version and user, helping resolve mid-paragraph or heading splits.
   */
  async loadAdjacentContextForChunks(
    userId: string,
    chunks: ReadonlyArray<{ chunkId: string; versionId: string; chunkIndex: number }>
  ): Promise<Map<string, string>> {
    const contextMap = new Map<string, string>();
    if (chunks.length === 0) return contextMap;

    const versionIds = [...new Set(chunks.map((c) => c.versionId))];
    const neighborIndices = [
      ...new Set(chunks.flatMap((c) => [Math.max(0, c.chunkIndex - 1), c.chunkIndex + 1])),
    ];

    const res = await this.pool.query<{
      version_id: string;
      chunk_index: number;
      content: string;
    }>(
      `SELECT dc.version_id, dc.chunk_index, dc.content
       FROM document_chunks dc
       JOIN document_versions dv
         ON dv.id = dc.version_id AND dv.user_id = dc.user_id
       JOIN documents d
         ON d.id = dc.document_id AND d.user_id = dc.user_id
       WHERE dc.user_id = $1
         AND dc.version_id = ANY($2::uuid[])
         AND dc.chunk_index = ANY($3::int[])
         AND dv.is_active = true
         AND d.deleted_at IS NULL`,
      [userId, versionIds, neighborIndices]
    );

    const byKey = new Map<string, string>();
    for (const row of res.rows) {
      byKey.set(`${row.version_id}:${row.chunk_index}`, row.content.trim());
    }

    for (const chunk of chunks) {
      const parts: string[] = [];
      if (chunk.chunkIndex > 0) {
        const prev = byKey.get(`${chunk.versionId}:${chunk.chunkIndex - 1}`);
        if (prev) {
          parts.push(`Preceding context: ...${prev.slice(-220).trim()}`);
        }
      }
      const next = byKey.get(`${chunk.versionId}:${chunk.chunkIndex + 1}`);
      if (next) {
        parts.push(`Following context: ${next.slice(0, 220).trim()}...`);
      }
      if (parts.length > 0) {
        contextMap.set(chunk.chunkId, parts.join("\n"));
      }
    }

    return contextMap;
  }
}
