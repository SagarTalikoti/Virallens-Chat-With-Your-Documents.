-- Forward-only migration 0002: Documents and immutable document versions

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  original_filename text NOT NULL CHECK (char_length(trim(original_filename)) > 0),
  active_version_id uuid NULL,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_documents_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_documents_user_active_created
  ON documents (user_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_documents_user_title
  ON documents (user_id, title)
  WHERE deleted_at IS NULL;

CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON documents
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

CREATE TABLE document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  user_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number >= 1),
  storage_key text NOT NULL UNIQUE CHECK (char_length(trim(storage_key)) > 0),
  mime_type text NOT NULL CHECK (char_length(trim(mime_type)) > 0),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  sha256 text NOT NULL CHECK (char_length(sha256) = 64),
  page_count integer NULL CHECK (page_count IS NULL OR page_count >= 1),
  processing_stage text NOT NULL DEFAULT 'uploaded' CHECK (
    processing_stage IN (
      'uploaded',
      'extracting_text',
      'processing_pages',
      'chunking',
      'generating_embeddings',
      'indexing',
      'ready',
      'failed'
    )
  ),
  is_active boolean NOT NULL DEFAULT false,
  error_message text NULL,
  extraction_warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  ready_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_doc_versions_document_owner
    FOREIGN KEY (document_id, user_id) REFERENCES documents(id, user_id) ON DELETE CASCADE,
  CONSTRAINT uq_doc_versions_doc_number UNIQUE (document_id, version_number),
  CONSTRAINT uq_doc_versions_id_doc_user UNIQUE (id, document_id, user_id),
  CONSTRAINT chk_doc_versions_active_requires_ready CHECK (NOT is_active OR processing_stage = 'ready')
);

-- Enforce at most one active version per document at all times
CREATE UNIQUE INDEX idx_document_versions_single_active
  ON document_versions (document_id)
  WHERE is_active = true;

CREATE INDEX idx_document_versions_doc_created
  ON document_versions (document_id, version_number DESC);

CREATE INDEX idx_document_versions_user_stage
  ON document_versions (user_id, processing_stage);

ALTER TABLE documents
  ADD CONSTRAINT fk_documents_active_version
  FOREIGN KEY (active_version_id) REFERENCES document_versions(id)
  ON DELETE SET NULL
  DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX idx_documents_active_version_id
  ON documents (active_version_id)
  WHERE active_version_id IS NOT NULL;

CREATE TRIGGER trg_document_versions_updated_at
  BEFORE UPDATE ON document_versions
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
