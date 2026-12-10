-- Forward-only migration 0003: Document chunks, tsvector full-text search, and pgvector HNSW index

CREATE TABLE document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  user_id uuid NOT NULL,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  page_number integer NOT NULL CHECK (page_number >= 1),
  section_title text NULL,
  content text NOT NULL CHECK (char_length(content) > 0),
  token_count integer NOT NULL CHECK (token_count >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  embedding vector(1536) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_chunks_version_doc_user
    FOREIGN KEY (version_id, document_id, user_id)
    REFERENCES document_versions(id, document_id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_chunks_version_index UNIQUE (version_id, chunk_index),
  CONSTRAINT uq_chunks_id_version_doc_user UNIQUE (id, version_id, document_id, user_id)
);

-- Vector similarity index (cosine distance operator <=>)
CREATE INDEX idx_document_chunks_embedding_hnsw
  ON document_chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Full-text search index for hybrid retrieval
CREATE INDEX idx_document_chunks_tsv_gin
  ON document_chunks USING gin (tsv);

-- Fast tenant + active version + page lookups
CREATE INDEX idx_document_chunks_user_version
  ON document_chunks (user_id, version_id);

CREATE INDEX idx_document_chunks_version_page
  ON document_chunks (version_id, page_number, chunk_index);

CREATE TRIGGER trg_document_chunks_updated_at
  BEFORE UPDATE ON document_chunks
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
