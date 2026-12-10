-- Forward-only migration 0011: Migrate user identity schema to Clerk (string user_id) & drop legacy sessions

DROP TABLE IF EXISTS sessions;

-- Drop foreign keys that depend on uuid user_id before altering column types to text
ALTER TABLE citations
  DROP CONSTRAINT IF EXISTS fk_citations_message_owner,
  DROP CONSTRAINT IF EXISTS fk_citations_chunk_provenance;

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS fk_messages_conversation_owner;

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS fk_conversations_document_owner,
  DROP CONSTRAINT IF EXISTS fk_conversations_user;

ALTER TABLE processing_jobs
  DROP CONSTRAINT IF EXISTS fk_processing_jobs_version_owner;

ALTER TABLE document_extracted_units
  DROP CONSTRAINT IF EXISTS fk_extracted_units_version_owner;

ALTER TABLE document_chunks
  DROP CONSTRAINT IF EXISTS fk_chunks_version_doc_user;

ALTER TABLE document_versions
  DROP CONSTRAINT IF EXISTS fk_doc_versions_document_owner;

ALTER TABLE documents
  DROP CONSTRAINT IF EXISTS documents_user_id_fkey;

-- Alter users primary key and metadata for Clerk + optional legacy account linking
ALTER TABLE users
  ALTER COLUMN id DROP DEFAULT,
  ALTER COLUMN id TYPE text USING id::text,
  ALTER COLUMN id SET DEFAULT gen_random_uuid()::text,
  ALTER COLUMN password_hash DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'legacy'
    CHECK (auth_provider IN ('clerk', 'legacy')),
  ADD COLUMN IF NOT EXISTS image_url text NULL;

ALTER TABLE users
  ALTER COLUMN auth_provider SET DEFAULT 'clerk';

-- Convert user_id columns across all tenant-scoped tables from uuid to text
ALTER TABLE documents
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE document_versions
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE document_chunks
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE document_extracted_units
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE processing_jobs
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE deletion_jobs
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE conversations
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE messages
  ALTER COLUMN user_id TYPE text USING user_id::text;

ALTER TABLE citations
  ALTER COLUMN user_id TYPE text USING user_id::text;

-- Recreate tenant ownership foreign keys with ON UPDATE CASCADE so verified legacy UUID -> Clerk ID linking cascades cleanly
ALTER TABLE documents
  ADD CONSTRAINT documents_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE document_versions
  ADD CONSTRAINT fk_doc_versions_document_owner
  FOREIGN KEY (document_id, user_id) REFERENCES documents(id, user_id) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE document_chunks
  ADD CONSTRAINT fk_chunks_version_doc_user
  FOREIGN KEY (version_id, document_id, user_id)
  REFERENCES document_versions(id, document_id, user_id)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE document_extracted_units
  ADD CONSTRAINT fk_extracted_units_version_owner
  FOREIGN KEY (version_id, document_id, user_id)
  REFERENCES document_versions(id, document_id, user_id)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE processing_jobs
  ADD CONSTRAINT fk_processing_jobs_version_owner
  FOREIGN KEY (version_id, document_id, user_id)
  REFERENCES document_versions(id, document_id, user_id)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE conversations
  ADD CONSTRAINT fk_conversations_user
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT fk_conversations_document_owner
  FOREIGN KEY (document_id, user_id) REFERENCES documents(id, user_id) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE messages
  ADD CONSTRAINT fk_messages_conversation_owner
  FOREIGN KEY (conversation_id, user_id) REFERENCES conversations(id, user_id) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE citations
  ADD CONSTRAINT fk_citations_message_owner
  FOREIGN KEY (message_id, user_id) REFERENCES messages(id, user_id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT fk_citations_chunk_provenance
  FOREIGN KEY (chunk_id, version_id, document_id, user_id)
  REFERENCES document_chunks(id, version_id, document_id, user_id)
  ON DELETE CASCADE ON UPDATE CASCADE;
