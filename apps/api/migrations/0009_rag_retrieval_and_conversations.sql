-- Forward-only migration 0009: Stage 8 multi-document conversations, evidence metadata, and citation provenance

ALTER TABLE conversations
  ALTER COLUMN document_id DROP NOT NULL,
  ADD COLUMN selected_document_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD CONSTRAINT fk_conversations_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE messages
  ADD COLUMN evidence_status text NOT NULL DEFAULT 'sufficient' CHECK (
    evidence_status IN ('sufficient', 'partial', 'insufficient', 'conflicting')
  ),
  ADD COLUMN retrieval_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN prompt_injection_detected boolean NOT NULL DEFAULT false;

ALTER TABLE citations
  ADD COLUMN source_location jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN source_label text NOT NULL DEFAULT '',
  ADD COLUMN score double precision NULL;
