-- Forward-only migration 0008: Chunk metadata, embedding status tracking, and version indexing readiness

ALTER TABLE document_chunks
  ALTER COLUMN embedding DROP NOT NULL,
  ADD COLUMN content_hash text NOT NULL DEFAULT '',
  ADD COLUMN embedding_status text NOT NULL DEFAULT 'pending' CHECK (
    embedding_status IN ('pending', 'completed', 'failed')
  ),
  ADD COLUMN embedding_provider text NULL,
  ADD COLUMN embedding_model text NULL,
  ADD COLUMN embedding_dimensions integer NULL CHECK (
    embedding_dimensions IS NULL OR embedding_dimensions > 0
  ),
  ADD COLUMN embedding_error text NULL,
  ADD COLUMN embedded_at timestamptz NULL,
  ADD CONSTRAINT chk_document_chunks_completed_embedding CHECK (
    embedding_status <> 'completed'
    OR (embedding IS NOT NULL AND embedding_dimensions IS NOT NULL AND embedding_dimensions > 0)
  );

CREATE INDEX idx_document_chunks_user_doc_ver_status
  ON document_chunks (user_id, document_id, version_id, embedding_status);

CREATE INDEX idx_document_chunks_version_hash
  ON document_chunks (version_id, content_hash);

ALTER TABLE document_versions
  ADD COLUMN embedding_status text NOT NULL DEFAULT 'pending' CHECK (
    embedding_status IN ('pending', 'processing', 'succeeded', 'failed', 'skipped')
  ),
  ADD COLUMN embedding_provider text NULL,
  ADD COLUMN embedding_model text NULL,
  ADD COLUMN embedding_dimensions integer NULL CHECK (
    embedding_dimensions IS NULL OR embedding_dimensions > 0
  ),
  ADD COLUMN chunk_count integer NOT NULL DEFAULT 0 CHECK (chunk_count >= 0);

CREATE INDEX idx_document_versions_user_embed_active
  ON document_versions (user_id, embedding_provider, embedding_model, embedding_dimensions)
  WHERE is_active = true;
