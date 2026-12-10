-- Forward-only migration 0010: Stage 10 document lifecycle versioning and durable deletion cleanup tracking

ALTER TABLE document_versions
  ADD COLUMN original_filename text NULL;

UPDATE document_versions dv
SET original_filename = d.original_filename
FROM documents d
WHERE dv.document_id = d.id
  AND dv.user_id = d.user_id
  AND dv.original_filename IS NULL;

ALTER TABLE deletion_jobs
  ADD COLUMN document_title text NULL,
  ADD COLUMN storage_cleaned_at timestamptz NULL,
  ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Prevent duplicate active deletion cleanup jobs for the same document
CREATE UNIQUE INDEX idx_deletion_jobs_active_document
  ON deletion_jobs (document_id)
  WHERE document_id IS NOT NULL
    AND scope = 'document'
    AND status IN ('pending', 'processing');

CREATE INDEX idx_deletion_jobs_user_doc_created
  ON deletion_jobs (user_id, document_id, created_at DESC);
