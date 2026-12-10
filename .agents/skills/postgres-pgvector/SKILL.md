---
name: postgres-pgvector
description: >-
  Design normalized PostgreSQL schemas, forward migrations, foreign keys,
  indexes, and pgvector queries for ViralLens. Activate when writing SQL
  migrations, database repositories, pgvector similarity queries, full-text
  search queries, or modifying data ownership and document versioning logic.
---

# PostgreSQL & pgvector Engineering

Enforce relational integrity, fast retrieval, and airtight tenant + active-version isolation at the database layer.

## When to Activate

- Creating or modifying SQL migrations, schema definitions, indexes, or database clients.
- Writing or updating repository queries involving `documents`, `document_versions`, `document_chunks`, `conversations`, or `messages`.
- Tuning `pgvector` HNSW/IVFFlat indexes, cosine similarity queries, or hybrid full-text search.

## Before Editing: Inspect First

1. Read existing migration files, database pool/client setup, repository modules, and `pgvector` extension configuration before changing tables or queries.
2. Confirm the exact embedding vector dimension (e.g., `vector(1536)` or `vector(3072)`) and migration runner used in the project.

## Project Standards & Checklist

- [ ] **Normalized schema**: Separate `documents` (logical file owned by `user_id`), `document_versions` (immutable version snapshots with `version_number`, `is_active`, `status`, `storage_key`), and `document_chunks` (linked to `version_id` and `user_id` or joined safely).
- [ ] **Foreign keys & cascades**: Define explicit `REFERENCES ... ON DELETE CASCADE` (or intentional `RESTRICT` where needed) so deleting a document or user leaves zero orphaned chunks or citations.
- [ ] **Mandatory query predicates**: Every query reading or searching documents/chunks MUST filter by `user_id = $userId` AND active non-deleted version (`dv.is_active = true AND d.deleted_at IS NULL`).
- [ ] **Atomic version replacement**: Replacing a document must run in a single `BEGIN ... COMMIT` transaction: mark prior active version `is_active = false`, insert/activate new version `is_active = true`, and update `documents.active_version_id`.
- [ ] **Appropriate indexes**: Add B-tree indexes on foreign keys and `(user_id, created_at)`, GIN index on `tsvector` for hybrid keyword search, and partial or filtered `pgvector` HNSW index (`vector_cosine_ops`).
- [ ] **Parameterized SQL only**: Use bound parameters (`$1, $2`) for every dynamic value. Never interpolate strings into SQL.

See [Schema & Query Patterns Reference](./references/schema-and-queries.md) for table structures, index definitions, and pgvector query templates.

## Step-by-Step Implementation Workflow

1. **Inspect current schema & migrations**: Review all existing `.sql` migrations and query files.
2. **Author migration**: Write idempotent or strictly ordered versioned SQL migrations (`CREATE EXTENSION IF NOT EXISTS vector;`, tables, FKs, indexes).
3. **Implement typed repository functions**:
   - Enforce `userId` as a required first parameter on every user-scoped repository function.
   - Return strictly typed domain records (validate or map DB rows cleanly without `any`).
4. **Verify query plans & constraints**:
   - Apply migrations against a real PostgreSQL + pgvector database.
   - Run integration tests verifying cross-user isolation, version replacement exclusion, cascading deletes, and `EXPLAIN ANALYZE` on vector search.

## Common Mistakes to Avoid

- **Missing `user_id` or `is_active` filter in vector search**: Filtering only by `<=>` vector distance leaks other users' chunks or superseded document versions.
- **Unindexed foreign keys / `tsvector`**: Causing sequential scans on `document_chunks` during deletion or hybrid retrieval.
- **Mismatched vector dimensions or distance operators**: Using `<->` (L2) when the index is `vector_cosine_ops` (`<=>` cosine distance) silently bypasses the index.
- **String-interpolated `ORDER BY` or `LIMIT`**: Always whitelist sort columns and bind `LIMIT` as an integer parameter.

## Official Documentation

- [PostgreSQL Official Documentation](https://www.postgresql.org/docs/current/)
- [pgvector Documentation & Indexing](https://github.com/pgvector/pgvector)
- [PostgreSQL Full Text Search](https://www.postgresql.org/docs/current/textsearch.html)
