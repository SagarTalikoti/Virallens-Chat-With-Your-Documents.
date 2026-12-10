-- Forward-only migration 0006: Multi-format metadata, extraction status, and structured chunk locations

ALTER TABLE document_versions
  ADD COLUMN file_extension text NOT NULL DEFAULT '' CHECK (char_length(file_extension) <= 32),
  ADD COLUMN detected_format text NOT NULL DEFAULT 'pdf' CHECK (char_length(trim(detected_format)) > 0),
  ADD COLUMN format_category text NOT NULL DEFAULT 'document' CHECK (
    format_category IN (
      'document',
      'spreadsheet',
      'presentation',
      'web_data',
      'email',
      'image',
      'code'
    )
  ),
  ADD COLUMN detected_mime_type text NOT NULL DEFAULT 'application/pdf' CHECK (
    char_length(trim(detected_mime_type)) > 0
  ),
  ADD COLUMN extraction_status text NOT NULL DEFAULT 'pending' CHECK (
    extraction_status IN ('pending', 'processing', 'succeeded', 'failed', 'unsupported')
  ),
  ADD COLUMN extraction_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX idx_document_versions_user_format
  ON document_versions (user_id, format_category, detected_format);

CREATE INDEX idx_document_versions_extraction_status
  ON document_versions (user_id, extraction_status);

ALTER TABLE document_chunks
  ADD COLUMN source_location jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN source_label text NOT NULL DEFAULT '';

CREATE INDEX idx_document_chunks_source_location_gin
  ON document_chunks USING gin (source_location);
