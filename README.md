# ViralLens — Chat With Your Documents

Grounded document intelligence platform built with Next.js App Router, Express + TypeScript, PostgreSQL (`pgvector`), and S3-compatible private object storage.

> **Current Implementation Status**: Stage 3 (Database Architecture & Migrations) is implemented. Authentication, upload/storage, PDF ingestion, RAG, and frontend chat screens will be built in subsequent stages.

---

## Database Architecture

ViralLens uses **PostgreSQL 16** with the **`pgvector`** extension (`vector(1536)`) and built-in PostgreSQL full-text search (`tsvector` + GIN) as a unified transactional, relational, vector, and durable job-queue store.

### Design Principles

- **Database-enforced tenant isolation**: Core tables (`documents`, `document_versions`, `document_chunks`, `conversations`, `messages`, `citations`) carry `user_id` and composite foreign keys such as `(version_id, document_id, user_id)` and `(document_id, user_id)` so cross-user ownership mismatches are rejected at the constraint level, not only in application code.
- **Immutable document versioning**: Uploading a replacement file creates a new `document_versions` row (`version_number` incremented). A check constraint (`chk_doc_versions_active_requires_ready`) forbids marking an unready version active, and a partial unique index (`idx_document_versions_single_active`) guarantees at most one `is_active = true` version per document. Failed replacements never deactivate the prior active version.
- **Page-accurate chunk provenance**: Every `document_chunks` row references the exact `version_id` and `page_number` (`>= 1`), plus generated `tsv` (`tsvector`) and `embedding` (`vector(1536)`).
- **Hybrid search indexing**:
  - `idx_document_chunks_embedding_hnsw`: HNSW index using `vector_cosine_ops` (`<=>`).
  - `idx_document_chunks_tsv_gin`: GIN index over `to_tsvector('english', content)`.
  - `idx_document_chunks_user_version`: B-tree index scoping retrieval by `(user_id, version_id)`.
- **Durable job queues**:
  - `processing_jobs` uses `status IN ('pending', 'processing', 'completed', 'failed')`, `retry_count`, `max_attempts`, `started_at`, `completed_at`, and partial indexes supporting concurrent worker claiming via `FOR UPDATE SKIP LOCKED`.
  - `deletion_jobs` tracks external object-storage cleanup keys independently of `ON DELETE CASCADE` so storage cleanup survives hard deletion of database rows and can be retried reliably.

### Schema Overview (10 Domain Tables + Migration Tracking)

| Table               | Purpose                                            | Key Constraints / Relationships                                                                                |
| :------------------ | :------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| `users`             | Registered accounts                                | Lowercase normalized unique `email`                                                                            |
| `sessions`          | Hashed opaque cookie sessions                      | `user_id -> users(id) ON DELETE CASCADE`, unique `token_hash`                                                  |
| `documents`         | Logical document owned by a user                   | `user_id -> users(id)`, deferred FK `active_version_id -> document_versions(id)`                               |
| `document_versions` | Immutable uploaded file versions                   | `is_active` requires `processing_stage = 'ready'`; partial unique index `(document_id) WHERE is_active = true` |
| `document_chunks`   | Page-attributed text + `vector(1536)` + `tsvector` | Composite FK `(version_id, document_id, user_id)`, HNSW + GIN indexes                                          |
| `conversations`     | Document-scoped chat threads                       | Composite FK `(document_id, user_id) -> documents(id, user_id) ON DELETE CASCADE`                              |
| `messages`          | User & assistant messages                          | Composite FK `(conversation_id, user_id)`, `insufficient_evidence` flag                                        |
| `citations`         | Grounded links to retrieved chunks                 | Composite FK to `messages` and `document_chunks(id, version_id, document_id, user_id)`                         |
| `processing_jobs`   | Durable PDF ingestion jobs                         | Partial unique index per active version, `FOR UPDATE SKIP LOCKED` claim index                                  |
| `deletion_jobs`     | Retryable external storage cleanup queue           | Decoupled from DB cascades (`scope`: `document` \| `account`, `storage_keys` JSONB)                            |
| `schema_migrations` | Applied migration registry                         | Tracks `version`, `filename`, `checksum_sha256`, `execution_ms`, `applied_at`                                  |

---

## Starting PostgreSQL (Local Development)

1. Copy `.env.example` to `.env` if you have not already (do not commit `.env`):
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL (`pgvector/pgvector:pg16`) and wait until healthy:
   ```bash
   docker compose up -d postgres
   docker compose ps
   ```

---

## Running & Inspecting Migrations

Migrations live in `apps/api/migrations/` (`0001_*.sql` through `0005_*.sql`) and are executed in deterministic version order under a PostgreSQL advisory lock (`pg_advisory_lock`).

- **Apply all pending migrations**:
  ```bash
  pnpm db:migrate
  ```
- **Check migration status and checksum verification**:
  ```bash
  pnpm db:status
  ```

### Forward-Only Migration Policy

ViralLens uses **forward-only SQL migrations** in production:

- Already-applied migration files must never be edited (checksum mismatches fail loudly).
- Schema changes or rollbacks are performed by authoring a new numbered forward migration (e.g., `0006_*.sql`), avoiding accidental `DROP` data loss in live databases.
- In isolated local/CI test databases, integration tests spin up and tear down clean ephemeral databases (`CREATE DATABASE ...` / `DROP DATABASE ...`) to verify migrations from an empty state.

---

## Inspecting Database State

You can inspect tables, extensions, foreign keys, and indexes via `docker exec` (no host `psql` installation required):

```bash
docker exec -it virallens-postgres psql -U virallens -d virallens -c "\dt"
docker exec -it virallens-postgres psql -U virallens -d virallens -c "SELECT * FROM schema_migrations ORDER BY version;"
docker exec -it virallens-postgres psql -U virallens -d virallens -c "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';"
```

---

## Verification & Testing Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
# Run PostgreSQL integration tests (requires running Postgres container + RUN_DB_TESTS=1)
RUN_DB_TESTS=1 pnpm --filter @virallens/api test
```

---

## Schema Decisions & Trade-Offs

1. **Composite Foreign Keys vs. Application-Only Ownership Checks**: Adding `(id, user_id)` and `(id, document_id, user_id)` unique keys lets PostgreSQL reject cross-tenant links physically. _Trade-off_: slightly wider child indexes, gained defense-in-depth against IDOR bugs.
2. **Fixed `vector(1536)` Column**: Aligns with standard 1536-dim hosted embedding models (`text-embedding-3-small`) so HNSW indexing works cleanly. _Trade-off_: switching to a different embedding dimension later requires an explicit forward migration to re-dimension and re-embed active chunks.
3. **PostgreSQL Job Queue vs. Redis/BullMQ**: `processing_jobs` and `deletion_jobs` use `FOR UPDATE SKIP LOCKED` in Postgres. _Trade-off_: avoids extra Redis infrastructure and keeps job creation atomic with version writes; sufficient for moderate document ingestion throughput.
4. **HNSW Filtered Recall**: Filtering an HNSW index by `user_id` and `is_active = true` can under-fetch when a user owns a small fraction of total chunks. _Trade-off_: mitigated in Stage 8 retrieval via larger candidate limits per branch and `hnsw.iterative_scan` where supported.
