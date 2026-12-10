-- Forward-only migration 0004: Conversations, messages, and chunk-verified citations

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  document_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_conversations_document_owner
    FOREIGN KEY (document_id, user_id) REFERENCES documents(id, user_id) ON DELETE CASCADE,
  CONSTRAINT uq_conversations_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_conversations_user_updated
  ON conversations (user_id, updated_at DESC);

CREATE INDEX idx_conversations_document_id
  ON conversations (document_id);

CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON conversations
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  insufficient_evidence boolean NOT NULL DEFAULT false,
  model text NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_messages_conversation_owner
    FOREIGN KEY (conversation_id, user_id) REFERENCES conversations(id, user_id) ON DELETE CASCADE,
  CONSTRAINT uq_messages_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_messages_conversation_created
  ON messages (conversation_id, created_at ASC);

CREATE INDEX idx_messages_user_id
  ON messages (user_id);

CREATE TRIGGER trg_messages_updated_at
  BEFORE UPDATE ON messages
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

CREATE TABLE citations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL,
  chunk_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  user_id uuid NOT NULL,
  citation_number integer NOT NULL CHECK (citation_number >= 1),
  page_number integer NOT NULL CHECK (page_number >= 1),
  excerpt text NOT NULL CHECK (char_length(excerpt) > 0),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_citations_message_owner
    FOREIGN KEY (message_id, user_id) REFERENCES messages(id, user_id) ON DELETE CASCADE,
  CONSTRAINT fk_citations_chunk_provenance
    FOREIGN KEY (chunk_id, version_id, document_id, user_id)
    REFERENCES document_chunks(id, version_id, document_id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_citations_message_number UNIQUE (message_id, citation_number)
);

CREATE INDEX idx_citations_message_id ON citations (message_id);
CREATE INDEX idx_citations_chunk_id ON citations (chunk_id);
CREATE INDEX idx_citations_user_document ON citations (user_id, document_id);

CREATE TRIGGER trg_citations_updated_at
  BEFORE UPDATE ON citations
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
