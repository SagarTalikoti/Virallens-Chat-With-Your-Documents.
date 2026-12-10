-- Forward-only migration 0007: Persisted extracted content units & processing timestamps

ALTER TABLE document_versions
  ADD COLUMN processing_started_at timestamptz NULL,
  ADD COLUMN processing_completed_at timestamptz NULL;

CREATE TABLE document_extracted_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  user_id uuid NOT NULL,
  unit_index integer NOT NULL CHECK (unit_index >= 0),
  content_type text NOT NULL CHECK (
    content_type IN ('text', 'table', 'code', 'email', 'ocr_text')
  ),
  content text NOT NULL CHECK (char_length(content) > 0),
  source_location jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_label text NOT NULL CHECK (char_length(trim(source_label)) > 0),
  section_title text NULL,
  tables jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_extracted_units_version_owner
    FOREIGN KEY (version_id, document_id, user_id)
    REFERENCES document_versions(id, document_id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_extracted_units_version_index UNIQUE (version_id, unit_index)
);

CREATE INDEX idx_extracted_units_user_version
  ON document_extracted_units (user_id, version_id, unit_index ASC);

CREATE INDEX idx_extracted_units_source_location_gin
  ON document_extracted_units USING gin (source_location);

CREATE TRIGGER trg_document_extracted_units_updated_at
  BEFORE UPDATE ON document_extracted_units
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
