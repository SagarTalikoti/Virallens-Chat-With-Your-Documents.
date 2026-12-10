# PostgreSQL & pgvector Reference

## Core Normalized Data Model

- `users`: `id (uuid PK)`, `email (citext/text unique)`, `password_hash`, `created_at`
- `documents`: `id (uuid PK)`, `user_id (uuid FK -> users.id ON DELETE CASCADE)`, `title`, `active_version_id (uuid nullable)`, `deleted_at (timestamptz nullable)`, `created_at`, `updated_at`
- `document_versions`: `id (uuid PK)`, `document_id (uuid FK -> documents.id ON DELETE CASCADE)`, `version_number (int)`, `storage_key (text)`, `sha256 (text)`, `page_count (int)`, `status (text: pending|processing|ready|failed)`, `is_active (boolean)`, `error_message (text nullable)`, `created_at`
  - Enforce at most one active version per document via partial unique index:
    `CREATE UNIQUE INDEX idx_doc_versions_one_active ON document_versions (document_id) WHERE is_active = true;`
- `document_chunks`: `id (uuid PK)`, `document_id (uuid FK -> documents.id ON DELETE CASCADE)`, `version_id (uuid FK -> document_versions.id ON DELETE CASCADE)`, `user_id (uuid FK -> users.id ON DELETE CASCADE)`, `chunk_index (int)`, `page_number (int)`, `section_title (text nullable)`, `content (text)`, `tsv (tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED)`, `embedding (vector(1536))`

## Index Guidelines

```sql
-- Vector similarity (cosine distance <=>)
CREATE INDEX idx_chunks_embedding_hnsw
  ON document_chunks USING hnsw (embedding vector_cosine_ops);

-- Hybrid full-text search
CREATE INDEX idx_chunks_tsv_gin
  ON document_chunks USING gin (tsv);

-- Fast tenant + version scoping
CREATE INDEX idx_chunks_user_version
  ON document_chunks (user_id, version_id);
```

## Safe Vector Retrieval Pattern

Always join `documents` and `document_versions` (or enforce `dv.is_active = true AND d.deleted_at IS NULL AND dc.user_id = $1`) so neither deleted documents nor superseded versions ever enter retrieval:

```sql
SELECT
  dc.id,
  dc.document_id,
  d.title AS document_title,
  dc.page_number,
  dc.content,
  1 - (dc.embedding <=> $2::vector) AS similarity
FROM document_chunks dc
JOIN document_versions dv ON dv.id = dc.version_id
JOIN documents d ON d.id = dc.document_id
WHERE dc.user_id = $1
  AND dv.is_active = true
  AND dv.status = 'ready'
  AND d.deleted_at IS NULL
  AND ($3::uuid[] IS NULL OR dc.document_id = ANY($3::uuid[]))
ORDER BY dc.embedding <=> $2::vector
LIMIT $4;
```

Note on pgvector iterative scan (`SET LOCAL hnsw.iterative_scan = strict_order;` in pgvector >= 0.8.0): when a selective `WHERE dc.user_id = $1` filter is applied alongside an HNSW index, verify with `EXPLAIN ANALYZE` that filtered recall isn't truncated at `ef_search` (raise `hnsw.ef_search` or enable iterative scan if supported by installed pgvector version).
