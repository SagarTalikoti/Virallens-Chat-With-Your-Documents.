import crypto from "node:crypto";
import path from "node:path";
import {
  DocumentChunksResponseSchema,
  DocumentStatusResponseSchema,
  UploadDocumentResponseSchema,
} from "@virallens/shared";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { runMigrations } from "../../db/migrator.js";
import type { EmbeddingProvider } from "../../lib/ai/types.js";
import { checkDatabaseHealth, createDatabasePool } from "../../lib/db.js";
import { createLogger } from "../../lib/logger.js";
import { DocumentChunkerService } from "../chunking/chunker.service.js";
import { EmbeddingProviderError, formatVectorForPg } from "../embeddings/embedding-utils.js";
import { DocumentIndexingService } from "./indexing.service.js";
import { IndexingRepository } from "./indexing.repo.js";
import { IngestionRepository } from "../ingestion/ingestion.repo.js";
import { IngestionWorkerService } from "../ingestion/ingestion-worker.service.js";
import { createDefaultExtractorRegistry } from "../ingestion/registry.js";
import type { ExtractionLimits } from "../ingestion/types.js";
import { S3StorageProvider } from "../storage/s3-storage.service.js";

const BASE_DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://virallens:virallens_dev_password@localhost:5433/virallens";
const STORAGE_ENDPOINT = process.env.STORAGE_ENDPOINT ?? "http://localhost:9000";
const STORAGE_BUCKET = process.env.STORAGE_BUCKET ?? "virallens-private";
const STORAGE_ACCESS_KEY = process.env.STORAGE_ACCESS_KEY_ID ?? "minioadmin";
const STORAGE_SECRET_KEY = process.env.STORAGE_SECRET_ACCESS_KEY ?? "minioadmin_dev_password";

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === "1";
const ALLOWED_ORIGIN = "http://localhost:3000";
const COOKIE_NAME = "virallens_session";
const SESSION_SECRET = "test-session-secret-minimum-32-characters-long";

function buildDbUrl(baseUrl: string, databaseName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

function extractSessionCookie(setCookieHeader: string[] | string | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!match) throw new Error(`Missing ${COOKIE_NAME} cookie`);
  return match.split(";")[0]!;
}

function buildDeterministicVector(text: string, dimensions = 1536): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  const hash = crypto.createHash("sha256").update(text).digest();
  // Create deterministic unit vector keyed on domain words + hash
  if (/revenue|ebitda|profit|earnings/i.test(text)) vec[0] = 0.9;
  if (/security|encryption|tenant|isolation/i.test(text)) vec[1] = 0.9;
  if (/latency|throughput|index|vector/i.test(text)) vec[2] = 0.9;
  for (let i = 0; i < 16; i++) {
    vec[10 + i] = ((hash[i] ?? 0) + 1) / 256;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

describe.skipIf(!RUN_DB_TESTS)(
  "Stage 7 chunking, batch embeddings, pgvector & version indexing",
  () => {
    const testDbName = `virallens_index_test_${Date.now()}`;
    const migrationsDir = path.resolve(import.meta.dirname, "../../../migrations");
    const logger = createLogger("silent");
    const uploadedKeys: string[] = [];

    const limits: ExtractionLimits = {
      maxFileSizeBytes: 5 * 1024 * 1024,
      maxPdfPages: 50,
      maxSpreadsheetSheets: 20,
      maxPresentationSlides: 50,
      maxExtractedChars: 500_000,
      maxArchiveUncompressedBytes: 10 * 1024 * 1024,
      maxArchiveEntries: 500,
      maxCompressionRatio: 100,
    };

    let adminPool: Pool;
    let testPool: Pool;
    let storage: S3StorageProvider;
    let ingestionRepo: IngestionRepository;
    let indexingRepo: IndexingRepository;
    let app: Express;
    let userACookie: string;
    let userBCookie: string;
    let userAId: string;
    let userBId: string;

    beforeAll(async () => {
      adminPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, "postgres"), 2);
      await adminPool.query(`CREATE DATABASE ${testDbName}`);
      testPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, testDbName), 6);
      await runMigrations(testPool, migrationsDir);

      storage = new S3StorageProvider({
        endpoint: STORAGE_ENDPOINT,
        region: "us-east-1",
        bucket: STORAGE_BUCKET,
        accessKeyId: STORAGE_ACCESS_KEY,
        secretAccessKey: STORAGE_SECRET_KEY,
        forcePathStyle: true,
      });
      await storage.ensureBucketExists();

      ingestionRepo = new IngestionRepository(testPool);
      indexingRepo = new IndexingRepository(testPool);

      app = createApp({
        corsOrigin: ALLOWED_ORIGIN,
        logger,
        checkReadiness: () => checkDatabaseHealth(testPool),
        pool: testPool,
        auth: {
          sessionSecret: SESSION_SECRET,
          cookieName: COOKIE_NAME,
          sessionTtlHours: 24,
          isProduction: false,
          rateLimitWindowMs: 60_000,
          rateLimitMax: 50,
        },
        documents: {
          storage,
          limits: {
            maxUploadBytes: limits.maxFileSizeBytes,
            maxArchiveUncompressedBytes: limits.maxArchiveUncompressedBytes,
            maxArchiveEntries: limits.maxArchiveEntries,
            maxCompressionRatio: limits.maxCompressionRatio,
          },
          signedUrlTtlSeconds: 120,
          uploadRateLimitMax: 50,
        },
      });

      const regA = await request(app)
        .post("/auth/register")
        .set("Origin", ALLOWED_ORIGIN)
        .send({ name: "Index Alice", email: "alice-index@example.com", password: "Password123" });
      userACookie = extractSessionCookie(regA.headers["set-cookie"]);
      userAId = (regA.body as { user: { id: string } }).user.id;

      const regB = await request(app)
        .post("/auth/register")
        .set("Origin", ALLOWED_ORIGIN)
        .send({ name: "Index Bob", email: "bob-index@example.com", password: "Password123" });
      userBCookie = extractSessionCookie(regB.headers["set-cookie"]);
      userBId = (regB.body as { user: { id: string } }).user.id;
    });

    afterAll(async () => {
      for (const key of uploadedKeys) {
        await storage.deleteObject(key).catch(() => undefined);
      }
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

    it("chunks extracted content, persists 1536-dim pgvector embeddings, supports vector search & enforces user isolation", async () => {
      const aliceMd = [
        "# Security Policy",
        "Tenant encryption keys are strictly isolated per authenticated owner across storage buckets and database rows.",
        "# Revenue Forecast",
        "Annual recurring revenue grew 42 percent year over year with strong gross margins.",
      ].join("\n\n");

      const uploadA = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach("file", Buffer.from(aliceMd, "utf8"), {
          filename: "alice-handbook.md",
          contentType: "text/markdown",
        });
      expect(uploadA.status).toBe(201);
      const aliceDoc = UploadDocumentResponseSchema.parse(uploadA.body);

      const bobCsv = [
        "quarter,revenue,notes",
        "Q1,5100000,Strong enterprise expansion",
        "Q2,6250000,High renewal retention",
      ].join("\n");
      const uploadB = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userBCookie)
        .attach("file", Buffer.from(bobCsv, "utf8"), {
          filename: "bob-revenue.csv",
          contentType: "text/csv",
        });
      expect(uploadB.status).toBe(201);
      const bobDoc = UploadDocumentResponseSchema.parse(uploadB.body);

      const keyRows = await testPool.query<{ storage_key: string }>(
        `SELECT storage_key FROM document_versions`
      );
      for (const r of keyRows.rows) uploadedKeys.push(r.storage_key);

      const embedProvider: EmbeddingProvider = {
        providerName: "openai",
        modelName: "text-embedding-3-small",
        dimensions: 1536,
        embedTexts: (texts) => Promise.resolve(texts.map((t) => buildDeterministicVector(t, 1536))),
      };

      const chunker = new DocumentChunkerService({
        targetTokens: 25,
        maxTokens: 45,
        overlapTokens: 8,
      });
      const indexingService = new DocumentIndexingService(
        indexingRepo,
        chunker,
        embedProvider,
        logger,
        {
          embeddingBatchSize: 2,
        }
      );
      const worker = new IngestionWorkerService(
        ingestionRepo,
        storage,
        createDefaultExtractorRegistry({ ocrProvider: null }),
        logger,
        { limits, indexingRepo, indexingService }
      );

      while (await worker.processNextJob()) {
        // drain
      }

      // Verify Alice's document became active & ready
      const statusRes = await request(app)
        .get(`/api/documents/${aliceDoc.document.id}/status`)
        .set("Cookie", userACookie);
      expect(statusRes.status).toBe(200);
      const parsedStatus = DocumentStatusResponseSchema.parse(statusRes.body);
      expect(parsedStatus.processingStage).toBe("ready");
      expect(parsedStatus.embeddingStatus).toBe("succeeded");
      expect(parsedStatus.isActive).toBe(true);
      expect(parsedStatus.chunkCount).toBeGreaterThanOrEqual(2);

      // Inspect persisted chunks via API
      const chunksRes = await request(app)
        .get(`/api/documents/${aliceDoc.document.id}/chunks`)
        .set("Cookie", userACookie);
      expect(chunksRes.status).toBe(200);
      const aliceChunks = DocumentChunksResponseSchema.parse(chunksRes.body);
      expect(aliceChunks.embeddingStatus).toBe("succeeded");
      expect(aliceChunks.chunks.every((c) => c.embeddingStatus === "completed")).toBe(true);
      expect(aliceChunks.chunks.every((c) => c.embeddingDimensions === 1536)).toBe(true);
      expect(aliceChunks.chunks.every((c) => /^[a-f0-9]{64}$/.test(c.contentHash))).toBe(true);

      // Cross-user isolation: Bob cannot view Alice's chunks (404)
      expect(
        (
          await request(app)
            .get(`/api/documents/${aliceDoc.document.id}/chunks`)
            .set("Cookie", userBCookie)
        ).status
      ).toBe(404);

      // Vector similarity search in PostgreSQL returns highest matching chunk for user A only
      const queryVec = formatVectorForPg(
        buildDeterministicVector("security encryption isolation", 1536),
        1536
      );
      const searchRes = await testPool.query<{
        user_id: string;
        document_id: string;
        content: string;
        distance: number;
      }>(
        `SELECT dc.user_id, dc.document_id, dc.content, (dc.embedding <=> $2::vector) AS distance
       FROM document_chunks dc
       JOIN document_versions dv ON dv.id = dc.version_id
       JOIN documents d ON d.id = dc.document_id
       WHERE dc.user_id = $1
         AND dv.is_active = true
         AND dv.processing_stage = 'ready'
         AND d.deleted_at IS NULL
       ORDER BY dc.embedding <=> $2::vector
       LIMIT 3`,
        [userAId, queryVec]
      );
      expect(searchRes.rows.length).toBeGreaterThanOrEqual(1);
      expect(searchRes.rows.every((r) => r.user_id === userAId)).toBe(true);
      expect(searchRes.rows[0]?.content).toContain("Tenant encryption keys");
      expect(searchRes.rows.some((r) => r.document_id === bobDoc.document.id)).toBe(false);
    });

    it("handles partial batch failure recovery with idempotency, protects duplicate jobs, and preserves v1 when v2 fails", async () => {
      // 1. Create v1 for Alice and index cleanly
      const v1Upload = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach(
          "file",
          Buffer.from(
            [
              "Paragraph one describes Q1 revenue of $1.2M across SaaS accounts.",
              "Paragraph two describes customer churn dropping below 2 percent.",
              "Paragraph three describes deployment automation across two regions.",
              "Paragraph four describes audit logging retention of 365 days.",
            ].join("\n\n"),
            "utf8"
          ),
          { filename: "policy-v1.txt", contentType: "text/plain" }
        );
      expect(v1Upload.status).toBe(201);
      const v1Doc = UploadDocumentResponseSchema.parse(v1Upload.body);
      const docId = v1Doc.document.id;
      const v1Id = v1Doc.document.latestVersion.id;

      // Drain with reliable batched embedder (batchSize=2)
      let totalEmbedCalls = 0;
      const steadyEmbedder: EmbeddingProvider = {
        providerName: "openai",
        modelName: "text-embedding-3-small",
        dimensions: 1536,
        embedTexts: (texts) => {
          totalEmbedCalls += texts.length;
          return Promise.resolve(texts.map((t) => buildDeterministicVector(t, 1536)));
        },
      };
      const chunker = new DocumentChunkerService({
        targetTokens: 16,
        maxTokens: 28,
        overlapTokens: 4,
      });

      const steadyWorker = new IngestionWorkerService(
        ingestionRepo,
        storage,
        createDefaultExtractorRegistry({ ocrProvider: null }),
        logger,
        {
          limits,
          indexingRepo,
          indexingService: new DocumentIndexingService(
            indexingRepo,
            chunker,
            steadyEmbedder,
            logger,
            {
              embeddingBatchSize: 2,
            }
          ),
        }
      );
      while (await steadyWorker.processNextJob()) {
        // drain v1
      }

      const v1State = await testPool.query<{ processing_stage: string; is_active: boolean }>(
        `SELECT processing_stage, is_active FROM document_versions WHERE id = $1`,
        [v1Id]
      );
      expect(v1State.rows[0]).toEqual({ processing_stage: "ready", is_active: true });
      expect(totalEmbedCalls).toBeGreaterThanOrEqual(3);

      // 2. Upload replacement version v2 directly into DB + S3, test partial batch failure -> retry reuse
      const v2Id = crypto.randomUUID();
      const v2Key = `users/${userAId}/documents/${docId}/${v2Id}.txt`;
      uploadedKeys.push(v2Key);
      const v2Body = Buffer.from(
        [
          "Updated section one describes Q2 revenue rising to $1.9M globally.",
          "Updated section two explains new multi-region failover SLA guarantees.",
          "Updated section three documents customer SSO enforcement rules.",
          "Updated section four details encryption key rotation intervals.",
        ].join("\n\n"),
        "utf8"
      );
      await storage.putObject({
        key: v2Key,
        body: v2Body,
        contentType: "text/plain",
        contentLength: v2Body.length,
      });
      const sha2 = crypto.createHash("sha256").update(v2Body).digest("hex");
      await testPool.query(
        `INSERT INTO document_versions (
         id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type,
         file_extension, detected_format, format_category, file_size_bytes, sha256
       ) VALUES ($1, $2, $3, 2, $4, 'text/plain', 'text/plain', 'txt', 'txt', 'document', $5, $6)`,
        [v2Id, docId, userAId, v2Key, v2Body.length, sha2]
      );
      const jobV2 = await testPool.query<{ id: string }>(
        `INSERT INTO processing_jobs (document_id, version_id, user_id, status, max_attempts)
       VALUES ($1, $2, $3, 'pending', 2) RETURNING id`,
        [docId, v2Id, userAId]
      );
      const v2JobId = jobV2.rows[0]!.id;

      // Duplicate job protection on same version_id
      await expect(
        testPool.query(
          `INSERT INTO processing_jobs (document_id, version_id, user_id, status)
         VALUES ($1, $2, $3, 'pending')`,
          [docId, v2Id, userAId]
        )
      ).rejects.toThrow(/idx_processing_jobs_one_active_version/);

      // Simulate transient failure on batch #2 (chunks 2..3) after batch #1 (chunks 0..1) persisted
      let batchInvocation = 0;
      const flakyEmbedder: EmbeddingProvider = {
        providerName: "openai",
        modelName: "text-embedding-3-small",
        dimensions: 1536,
        embedTexts: (texts) => {
          batchInvocation += 1;
          if (batchInvocation === 2) {
            return Promise.reject(
              new EmbeddingProviderError("EMBEDDING_PROVIDER_TRANSIENT", "HTTP 429 rate limited", {
                retryable: true,
                statusCode: 429,
              })
            );
          }
          return Promise.resolve(texts.map((t) => buildDeterministicVector(t, 1536)));
        },
      };

      const flakyWorker = new IngestionWorkerService(
        ingestionRepo,
        storage,
        createDefaultExtractorRegistry({ ocrProvider: null }),
        logger,
        {
          limits,
          indexingRepo,
          indexingService: new DocumentIndexingService(
            indexingRepo,
            chunker,
            flakyEmbedder,
            logger,
            {
              embeddingBatchSize: 2,
            }
          ),
        }
      );

      expect(await flakyWorker.processNextJob()).toBe(true);

      // Partial failure must schedule retry WITHOUT deactivating v1 or activating v2
      const afterPartial = await testPool.query<{ status: string; retry_count: number }>(
        `SELECT status, retry_count FROM processing_jobs WHERE id = $1`,
        [v2JobId]
      );
      expect(afterPartial.rows[0]).toEqual({ status: "pending", retry_count: 1 });

      const chunkStatesMidRetry = await testPool.query<{ embedding_status: string }>(
        `SELECT embedding_status FROM document_chunks WHERE version_id = $1 ORDER BY chunk_index ASC`,
        [v2Id]
      );
      expect(chunkStatesMidRetry.rows[0]?.embedding_status).toBe("completed");
      expect(chunkStatesMidRetry.rows[1]?.embedding_status).toBe("completed");
      expect(chunkStatesMidRetry.rows[2]?.embedding_status).toBe("failed");

      const v1StillActive = await testPool.query<{ id: string }>(
        `SELECT id FROM document_versions WHERE document_id = $1 AND is_active = true`,
        [docId]
      );
      expect(v1StillActive.rows.map((r) => r.id)).toEqual([v1Id]);

      // Make job runnable immediately and prove retry reuses batch 1 (does NOT re-embed completed chunks)
      await testPool.query(`UPDATE processing_jobs SET run_after = NOW() WHERE id = $1`, [v2JobId]);
      let embedCallsOnRetry = 0;
      const countingEmbedder: EmbeddingProvider = {
        providerName: "openai",
        modelName: "text-embedding-3-small",
        dimensions: 1536,
        embedTexts: (texts) => {
          embedCallsOnRetry += texts.length;
          return Promise.resolve(texts.map((t) => buildDeterministicVector(t, 1536)));
        },
      };
      const resumeWorker = new IngestionWorkerService(
        ingestionRepo,
        storage,
        createDefaultExtractorRegistry({ ocrProvider: null }),
        logger,
        {
          limits,
          indexingRepo,
          indexingService: new DocumentIndexingService(
            indexingRepo,
            chunker,
            countingEmbedder,
            logger,
            {
              embeddingBatchSize: 2,
            }
          ),
        }
      );

      expect(await resumeWorker.processNextJob()).toBe(true);
      // Batch 1 (2 chunks) was reused, so retry only embedded the remaining failed/pending chunks
      expect(embedCallsOnRetry).toBeLessThan(chunkStatesMidRetry.rows.length);

      // v2 is now active, v1 is deactivated, and active queries see only v2
      const activeAfterSwap = await testPool.query<{
        id: string;
        version_number: number;
        processing_stage: string;
      }>(
        `SELECT id, version_number, processing_stage FROM document_versions WHERE document_id = $1 AND is_active = true`,
        [docId]
      );
      expect(activeAfterSwap.rows).toEqual([
        { id: v2Id, version_number: 2, processing_stage: "ready" },
      ]);

      const activeChunksRes = await testPool.query<{ content: string; version_id: string }>(
        `SELECT dc.content, dc.version_id
       FROM document_chunks dc
       JOIN document_versions dv ON dv.id = dc.version_id
       WHERE dc.user_id = $1 AND dc.document_id = $2 AND dv.is_active = true`,
        [userAId, docId]
      );
      expect(activeChunksRes.rows.every((r) => r.version_id === v2Id)).toBe(true);
      expect(activeChunksRes.rows.some((r) => r.content.includes("Updated section"))).toBe(true);
      expect(activeChunksRes.rows.some((r) => r.content.includes("Q1 revenue of $1.2M"))).toBe(
        false
      );

      // 3. Incompatible schema dimension fails loudly without creating partial corrupted chunks
      const badDimIndexer = new DocumentIndexingService(
        indexingRepo,
        chunker,
        {
          providerName: "gemini",
          modelName: "gemini-embedding-001",
          dimensions: 768,
          embedTexts: () => Promise.resolve([]),
        },
        logger
      );
      await expect(badDimIndexer.verifySchemaCompatibility()).rejects.toMatchObject({
        code: "EMBEDDING_SCHEMA_DIMENSION_MISMATCH",
      });

      // 4. Failed replacement v3 must preserve active v2 and never leak into active chunks
      const v3Id = crypto.randomUUID();
      const v3Key = `users/${userAId}/documents/${docId}/${v3Id}.txt`;
      uploadedKeys.push(v3Key);
      const v3Body = Buffer.from("Replacement v3 text that fails during embedding.", "utf8");
      await storage.putObject({
        key: v3Key,
        body: v3Body,
        contentType: "text/plain",
        contentLength: v3Body.length,
      });
      const sha3 = crypto.createHash("sha256").update(v3Body).digest("hex");
      await testPool.query(
        `INSERT INTO document_versions (
         id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type,
         file_extension, detected_format, format_category, file_size_bytes, sha256
       ) VALUES ($1, $2, $3, 3, $4, 'text/plain', 'text/plain', 'txt', 'txt', 'document', $5, $6)`,
        [v3Id, docId, userAId, v3Key, v3Body.length, sha3]
      );
      await testPool.query(
        `INSERT INTO processing_jobs (document_id, version_id, user_id, status, max_attempts)
       VALUES ($1, $2, $3, 'pending', 1)`,
        [docId, v3Id, userAId]
      );

      const terminalFailWorker = new IngestionWorkerService(
        ingestionRepo,
        storage,
        createDefaultExtractorRegistry({ ocrProvider: null }),
        logger,
        {
          limits,
          indexingRepo,
          indexingService: new DocumentIndexingService(
            indexingRepo,
            chunker,
            {
              providerName: "openai",
              modelName: "text-embedding-3-small",
              dimensions: 1536,
              embedTexts: () =>
                Promise.reject(
                  new EmbeddingProviderError("EMBEDDING_NOT_CONFIGURED", "Missing API key", {
                    notConfigured: true,
                    retryable: false,
                  })
                ),
            },
            logger
          ),
        }
      );

      expect(await terminalFailWorker.processNextJob()).toBe(true);

      const v3State = await testPool.query<{
        processing_stage: string;
        extraction_status: string;
        embedding_status: string;
        is_active: boolean;
      }>(
        `SELECT processing_stage, extraction_status, embedding_status, is_active
       FROM document_versions WHERE id = $1`,
        [v3Id]
      );
      expect(v3State.rows[0]).toEqual({
        processing_stage: "failed",
        extraction_status: "succeeded",
        embedding_status: "failed",
        is_active: false,
      });

      // v2 stays active!
      const stillV2 = await testPool.query<{ id: string }>(
        `SELECT id FROM document_versions WHERE document_id = $1 AND is_active = true`,
        [docId]
      );
      expect(stillV2.rows.map((r) => r.id)).toEqual([v2Id]);

      // Suppress unused variable warning while keeping strict isolation verified
      expect(userBId).not.toBe(userAId);
    });
  }
);
