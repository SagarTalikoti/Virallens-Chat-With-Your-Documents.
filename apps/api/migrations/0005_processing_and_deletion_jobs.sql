-- Forward-only migration 0005: Durable processing_jobs and deletion_jobs

CREATE TABLE processing_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  error_code text NULL,
  error_message text NULL,
  run_after timestamptz NOT NULL DEFAULT NOW(),
  locked_at timestamptz NULL,
  locked_by text NULL,
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_processing_jobs_version_owner
    FOREIGN KEY (version_id, document_id, user_id)
    REFERENCES document_versions(id, document_id, user_id)
    ON DELETE CASCADE
);

-- At most one active/queued processing job per document version
CREATE UNIQUE INDEX idx_processing_jobs_one_active_version
  ON processing_jobs (version_id)
  WHERE status IN ('pending', 'processing');

-- Optimal index for FOR UPDATE SKIP LOCKED worker claiming
CREATE INDEX idx_processing_jobs_claimable
  ON processing_jobs (run_after ASC, created_at ASC)
  WHERE status = 'pending';

-- Index for stale worker lock recovery
CREATE INDEX idx_processing_jobs_stale_locks
  ON processing_jobs (locked_at ASC)
  WHERE status = 'processing';

CREATE INDEX idx_processing_jobs_user_status
  ON processing_jobs (user_id, status, created_at DESC);

CREATE TRIGGER trg_processing_jobs_updated_at
  BEFORE UPDATE ON processing_jobs
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Durable external cleanup queue (decoupled from CASCADE deletes so storage keys survive DB row removal)
CREATE TABLE deletion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  document_id uuid NULL,
  scope text NOT NULL CHECK (scope IN ('document', 'account')),
  storage_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  error_message text NULL,
  run_after timestamptz NOT NULL DEFAULT NOW(),
  locked_at timestamptz NULL,
  locked_by text NULL,
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_deletion_jobs_claimable
  ON deletion_jobs (run_after ASC, created_at ASC)
  WHERE status = 'pending';

CREATE INDEX idx_deletion_jobs_stale_locks
  ON deletion_jobs (locked_at ASC)
  WHERE status = 'processing';

CREATE INDEX idx_deletion_jobs_user_created
  ON deletion_jobs (user_id, created_at DESC);

CREATE TRIGGER trg_deletion_jobs_updated_at
  BEFORE UPDATE ON deletion_jobs
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
