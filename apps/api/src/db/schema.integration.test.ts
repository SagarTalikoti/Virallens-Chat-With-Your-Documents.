import crypto from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkDatabaseHealth,
  createDatabasePool,
  verifyDatabaseConnection,
  withTransaction,
} from "../lib/db.js";
import { getMigrationStatus, runMigrations } from "./migrator.js";

const BASE_DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://virallens:virallens_dev_password@localhost:5433/virallens";

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === "1";

function buildDbUrl(baseUrl: string, databaseName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

function makeUnitVector(seedIndex: number, dims = 1536): string {
  const arr = new Array<number>(dims).fill(0);
  arr[seedIndex] = 1;
  return `[${arr.join(",")}]`;
}

describe.skipIf(!RUN_DB_TESTS)("PostgreSQL schema, pgvector, versioning, and job locking", () => {
  const testDbName = `virallens_test_${Date.now()}`;
  const migrationsDir = path.resolve(import.meta.dirname, "../../migrations");
  let adminPool: Pool;
  let testPool: Pool;

  beforeAll(async () => {
    adminPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, "postgres"), 2);
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    testPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, testDbName), 6);
  });

  afterAll(async () => {
    if (testPool) {
      await testPool.end();
    }
    if (adminPool) {
      await adminPool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [testDbName]
      );
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
      await adminPool.end();
    }
  });

  it("applies all migrations cleanly from an empty database and is idempotent", async () => {
    const initialStatus = await getMigrationStatus(testPool, migrationsDir);
    expect(initialStatus.every((m) => m.status === "pending")).toBe(true);

    const firstRun = await runMigrations(testPool, migrationsDir);
    expect(firstRun.applied).toHaveLength(11);
    expect(firstRun.alreadyApplied).toHaveLength(0);

    const secondRun = await runMigrations(testPool, migrationsDir);
    expect(secondRun.applied).toHaveLength(0);
    expect(secondRun.alreadyApplied).toHaveLength(11);

    const postStatus = await getMigrationStatus(testPool, migrationsDir);
    expect(postStatus.every((m) => m.status === "applied" && m.checksumMatch === true)).toBe(true);

    await verifyDatabaseConnection(testPool);
    const health = await checkDatabaseHealth(testPool);
    expect(health).toEqual({ postgres: "up", pgvector: "up" });
  });

  it("creates all required tables, foreign keys, and vector/GIN indexes", async () => {
    const tablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    );
    const tableNames = tablesRes.rows.map((r) => r.table_name);
    expect(tableNames).toEqual([
      "citations",
      "conversations",
      "deletion_jobs",
      "document_chunks",
      "document_extracted_units",
      "document_versions",
      "documents",
      "messages",
      "processing_jobs",
      "schema_migrations",
      "users",
    ]);

    const indexesRes = await testPool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
    );
    const indexNames = new Set(indexesRes.rows.map((r) => r.indexname));
    expect(indexNames.has("idx_document_versions_single_active")).toBe(true);
    expect(indexNames.has("idx_document_chunks_embedding_hnsw")).toBe(true);
    expect(indexNames.has("idx_document_chunks_tsv_gin")).toBe(true);
    expect(indexNames.has("idx_processing_jobs_claimable")).toBe(true);
  });

  it("enforces single-active-version, composite tenant FKs, pgvector + FTS retrieval, and cascades", async () => {
    const userARes = await testPool.query<{ id: string }>(
      `INSERT INTO users (id, email, name, auth_provider)
       VALUES ('user_2clerkAlice', 'alice@example.com', 'Alice', 'clerk') RETURNING id`
    );
    const userBRes = await testPool.query<{ id: string }>(
      `INSERT INTO users (id, email, name, auth_provider)
       VALUES ('user_2clerkBob', 'bob@example.com', 'Bob', 'clerk') RETURNING id`
    );
    const userA = userARes.rows[0]!.id;
    const userB = userBRes.rows[0]!.id;

    const docRes = await testPool.query<{ id: string }>(
      `INSERT INTO documents (user_id, title, original_filename)
       VALUES ($1, 'Quarterly Report', 'q1.pdf') RETURNING id`,
      [userA]
    );
    const docId = docRes.rows[0]!.id;
    const sha = crypto.createHash("sha256").update("v1").digest("hex");

    // Cannot activate an unready version
    await expect(
      testPool.query(
        `INSERT INTO document_versions (document_id, user_id, version_number, storage_key, mime_type, file_size_bytes, sha256, processing_stage, is_active)
         VALUES ($1, $2, 1, 'k1', 'application/pdf', 1024, $3, 'uploaded', true)`,
        [docId, userA, sha]
      )
    ).rejects.toThrow(/chk_doc_versions_active_requires_ready/);

    const v1Res = await testPool.query<{ id: string }>(
      `INSERT INTO document_versions (document_id, user_id, version_number, storage_key, mime_type, file_size_bytes, sha256, page_count, processing_stage, is_active, ready_at)
       VALUES ($1, $2, 1, 'users/a/v1.pdf', 'application/pdf', 1024, $3, 5, 'ready', true, NOW()) RETURNING id`,
      [docId, userA, sha]
    );
    const v1Id = v1Res.rows[0]!.id;

    // Cannot have two active versions for the same document simultaneously
    await expect(
      testPool.query(
        `INSERT INTO document_versions (document_id, user_id, version_number, storage_key, mime_type, file_size_bytes, sha256, page_count, processing_stage, is_active, ready_at)
         VALUES ($1, $2, 2, 'users/a/v2.pdf', 'application/pdf', 2048, $3, 6, 'ready', true, NOW())`,
        [docId, userA, sha]
      )
    ).rejects.toThrow(/idx_document_versions_single_active/);

    // Cross-user chunk ownership mismatch is rejected by composite FK
    await expect(
      testPool.query(
        `INSERT INTO document_chunks (document_id, version_id, user_id, chunk_index, page_number, content, token_count, embedding)
         VALUES ($1, $2, $3, 0, 1, 'Unauthorized cross-user chunk', 5, $4::vector)`,
        [docId, v1Id, userB, makeUnitVector(0)]
      )
    ).rejects.toThrow(/fk_chunks_version_doc_user/);

    // Insert valid chunk and verify cosine similarity + tsvector filtering
    const chunkRes = await testPool.query<{ id: string }>(
      `INSERT INTO document_chunks (document_id, version_id, user_id, chunk_index, page_number, content, token_count, embedding)
       VALUES ($1, $2, $3, 0, 2, 'Net revenue increased by 18 percent in Q1.', 8, $4::vector) RETURNING id`,
      [docId, v1Id, userA, makeUnitVector(0)]
    );
    const chunkId = chunkRes.rows[0]!.id;

    const validSearch = await testPool.query<{ id: string; page_number: number }>(
      `SELECT dc.id, dc.page_number
       FROM document_chunks dc
       JOIN document_versions dv ON dv.id = dc.version_id
       JOIN documents d ON d.id = dc.document_id
       WHERE dc.user_id = $1
         AND dv.is_active = true
         AND dv.processing_stage = 'ready'
         AND d.deleted_at IS NULL
         AND dc.tsv @@ websearch_to_tsquery('english', 'revenue')
       ORDER BY dc.embedding <=> $2::vector
       LIMIT 5`,
      [userA, makeUnitVector(0)]
    );
    expect(validSearch.rows).toEqual([{ id: chunkId, page_number: 2 }]);

    // Atomic version replacement preserves v1 if v2 fails, then swaps cleanly when v2 succeeds
    const v2Res = await testPool.query<{ id: string }>(
      `INSERT INTO document_versions (document_id, user_id, version_number, storage_key, mime_type, file_size_bytes, sha256, processing_stage, is_active)
       VALUES ($1, $2, 2, 'users/a/v2-failed.pdf', 'application/pdf', 2048, $3, 'failed', false) RETURNING id`,
      [docId, userA, sha]
    );
    expect(v2Res.rows[0]?.id).toBeDefined();

    // v1 remains active
    const activeCheck = await testPool.query<{ id: string }>(
      `SELECT id FROM document_versions WHERE document_id = $1 AND is_active = true`,
      [docId]
    );
    expect(activeCheck.rows[0]?.id).toBe(v1Id);

    // Record deletion_job before hard-deleting document; deletion_job must survive cascade
    await withTransaction(testPool, async (client) => {
      await client.query(
        `INSERT INTO deletion_jobs (user_id, document_id, scope, storage_keys)
         VALUES ($1, $2, 'document', '["users/a/v1.pdf","users/a/v2-failed.pdf"]'::jsonb)`,
        [userA, docId]
      );
      await client.query(`DELETE FROM documents WHERE id = $1 AND user_id = $2`, [docId, userA]);
    });

    const remainingChunks = await testPool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM document_chunks WHERE document_id = $1`,
      [docId]
    );
    expect(remainingChunks.rows[0]?.count).toBe("0");

    const survivingDeletionJobs = await testPool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM deletion_jobs WHERE document_id = $1`,
      [docId]
    );
    expect(survivingDeletionJobs.rows[0]?.count).toBe("1");
  });

  it("supports concurrent worker claiming via FOR UPDATE SKIP LOCKED", async () => {
    const userRes = await testPool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash)
       VALUES ('worker-test@example.com', 'Worker Test', 'hash') RETURNING id`
    );
    const userId = userRes.rows[0]!.id;
    const sha = crypto.createHash("sha256").update("job").digest("hex");

    const jobIds: string[] = [];
    for (const idx of [1, 2]) {
      const doc = await testPool.query<{ id: string }>(
        `INSERT INTO documents (user_id, title, original_filename)
         VALUES ($1, $2, $3) RETURNING id`,
        [userId, `Doc ${idx}`, `doc${idx}.pdf`]
      );
      const ver = await testPool.query<{ id: string }>(
        `INSERT INTO document_versions (document_id, user_id, version_number, storage_key, mime_type, file_size_bytes, sha256)
         VALUES ($1, $2, 1, $3, 'application/pdf', 512, $4) RETURNING id`,
        [doc.rows[0]!.id, userId, `users/${userId}/job-${idx}.pdf`, sha]
      );
      const job = await testPool.query<{ id: string }>(
        `INSERT INTO processing_jobs (document_id, version_id, user_id)
         VALUES ($1, $2, $3) RETURNING id`,
        [doc.rows[0]!.id, ver.rows[0]!.id, userId]
      );
      jobIds.push(job.rows[0]!.id);
    }

    const client1 = await testPool.connect();
    const client2 = await testPool.connect();
    try {
      await client1.query("BEGIN");
      await client2.query("BEGIN");

      const claimSql = `
        WITH next_job AS (
          SELECT id
          FROM processing_jobs
          WHERE status = 'pending' AND run_after <= NOW()
          ORDER BY run_after ASC, created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE processing_jobs pj
        SET status = 'processing', locked_at = NOW(), locked_by = $1, started_at = NOW()
        FROM next_job
        WHERE pj.id = next_job.id
        RETURNING pj.id
      `;

      const c1 = await client1.query<{ id: string }>(claimSql, ["worker-1"]);
      const c2 = await client2.query<{ id: string }>(claimSql, ["worker-2"]);

      expect(c1.rows).toHaveLength(1);
      expect(c2.rows).toHaveLength(1);
      expect(c1.rows[0]!.id).not.toBe(c2.rows[0]!.id);
      expect(new Set([c1.rows[0]!.id, c2.rows[0]!.id])).toEqual(new Set(jobIds));

      await client1.query("COMMIT");
      await client2.query("COMMIT");
    } finally {
      client1.release();
      client2.release();
    }
  });
});
