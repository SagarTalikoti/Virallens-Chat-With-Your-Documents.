import path from "node:path";
import {
  DeleteDocumentResponseSchema,
  DeletionJobListResponseSchema,
  DeletionJobSummarySchema,
  DocumentDetailResponseSchema,
  DocumentPreviewResponseSchema,
  DocumentVersionsResponseSchema,
  RagAskResponseSchema,
  ReplaceDocumentResponseSchema,
  RetrieveEvidenceResponseSchema,
  UploadDocumentResponseSchema,
  VerifiedCitationDetailSchema,
  VerifyCitationResponseSchema,
} from "@virallens/shared";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { runMigrations } from "../../db/migrator.js";
import type { EmbeddingProvider, LlmCompletionResponse, LlmProvider } from "../../lib/ai/types.js";
import { checkDatabaseHealth, createDatabasePool } from "../../lib/db.js";
import { createLogger } from "../../lib/logger.js";
import { DocumentChunkerService } from "../chunking/chunker.service.js";
import { IndexingRepository } from "../indexing/indexing.repo.js";
import { DocumentIndexingService } from "../indexing/indexing.service.js";
import { IngestionRepository } from "../ingestion/ingestion.repo.js";
import { IngestionWorkerService } from "../ingestion/ingestion-worker.service.js";
import { createDefaultExtractorRegistry } from "../ingestion/registry.js";
import { S3StorageProvider } from "../storage/s3-storage.service.js";
import type { StorageProvider } from "../storage/storage.types.js";
import { DeletionRepository } from "./deletion.repo.js";
import { DeletionWorkerService } from "./deletion-worker.service.js";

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
const SESSION_SECRET = "stage10-lifecycle-test-session-secret-32chars";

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

function createSemanticStubVector(text: string): number[] {
  const vec = new Array<number>(1536).fill(0);
  const lower = text.toLowerCase();
  if (lower.includes("phoenix") || lower.includes("v1") || lower.includes("legacy")) vec[0] = 3.0;
  if (lower.includes("aurora") || lower.includes("v2") || lower.includes("upgraded")) vec[1] = 3.0;
  if (lower.includes("zephyr") || lower.includes("v3")) vec[2] = 3.0;
  if (lower.includes("delete") || lower.includes("purge")) vec[3] = 3.0;
  vec[4] = 0.25;
  const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
  return vec.map((x) => x / norm);
}

class ToggleableEmbeddingProvider implements EmbeddingProvider {
  public readonly providerName = "mock-lifecycle";
  public readonly modelName = "mock-embed-v1";
  public readonly dimensions = 1536;
  public shouldFail = false;

  embedTexts(texts: readonly string[]): Promise<number[][]> {
    if (this.shouldFail) {
      return Promise.reject(new Error("Simulated embedding outage during replacement"));
    }
    return Promise.resolve(texts.map((t) => createSemanticStubVector(t)));
  }
}

class DeterministicEvidenceLlmProvider implements LlmProvider {
  public readonly providerName = "mock-lifecycle-llm";
  public readonly modelName = "mock-gpt-lifecycle";

  complete(): Promise<LlmCompletionResponse> {
    return Promise.resolve({
      model: this.modelName,
      content: JSON.stringify({
        answer:
          "Based on the active document evidence, the active version reports the codename [E1].",
        evidenceStatus: "sufficient",
        citations: [{ evidenceId: "E1", quote: "Codename" }],
        limitations: [],
      }),
    });
  }
}

describe.skipIf(!RUN_DB_TESTS)(
  "Stage 10 — Document versioning, atomic replacement, and durable deletion lifecycle",
  () => {
    const testDbName = `virallens_stage10_test_${Date.now()}`;
    const migrationsDir = path.resolve(import.meta.dirname, "../../../migrations");
    const logger = createLogger("silent");
    const createdStorageKeys: string[] = [];

    let adminPool: Pool;
    let testPool: Pool;
    let storage: S3StorageProvider;
    let app: Express;
    let embeddingProvider: ToggleableEmbeddingProvider;
    let ingestionWorker: IngestionWorkerService;
    let deletionRepo: DeletionRepository;
    let deletionWorker: DeletionWorkerService;
    let userACookie: string;
    let userBCookie: string;
    let userAId: string;

    async function drainIngestionWorker(): Promise<void> {
      while (await ingestionWorker.processNextJob()) {
        // drain queued extraction + indexing jobs
      }
    }

    async function drainDeletionWorker(
      worker: DeletionWorkerService = deletionWorker
    ): Promise<void> {
      while (await worker.processNextJob()) {
        // drain queued deletion cleanup jobs
      }
    }

    beforeAll(async () => {
      adminPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, "postgres"), 2);
      await adminPool.query(`CREATE DATABASE ${testDbName}`);
      testPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, testDbName), 8);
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

      embeddingProvider = new ToggleableEmbeddingProvider();
      const llmProvider = new DeterministicEvidenceLlmProvider();

      const limits = {
        maxFileSizeBytes: 5 * 1024 * 1024,
        maxPdfPages: 50,
        maxSpreadsheetSheets: 20,
        maxPresentationSlides: 50,
        maxExtractedChars: 500_000,
        maxArchiveUncompressedBytes: 10 * 1024 * 1024,
        maxArchiveEntries: 500,
        maxCompressionRatio: 100,
      };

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
          rateLimitMax: 200,
        },
        documents: {
          storage,
          limits: {
            maxUploadBytes: 5 * 1024 * 1024,
            maxArchiveUncompressedBytes: 10 * 1024 * 1024,
            maxArchiveEntries: 500,
            maxCompressionRatio: 100,
          },
          signedUrlTtlSeconds: 120,
          uploadRateLimitMax: 200,
        },
        rag: {
          embeddingProvider,
          llmProvider,
          retrievalConfig: {
            vectorCandidates: 20,
            lexicalCandidates: 20,
            finalTopK: 6,
            rrfK: 60,
            minVectorSimilarity: 0.15,
            maxChunksPerDoc: 6,
          },
          ragRateLimitMax: 200,
        },
      });

      const ingestionRepo = new IngestionRepository(testPool);
      const indexingRepo = new IndexingRepository(testPool);
      const chunker = new DocumentChunkerService({
        targetTokens: 250,
        maxTokens: 400,
        overlapTokens: 40,
      });
      const indexingService = new DocumentIndexingService(
        indexingRepo,
        chunker,
        embeddingProvider,
        logger,
        { embeddingBatchSize: 16 }
      );
      ingestionWorker = new IngestionWorkerService(
        ingestionRepo,
        storage,
        createDefaultExtractorRegistry({ ocrProvider: null }),
        logger,
        { limits, indexingRepo, indexingService }
      );

      deletionRepo = new DeletionRepository(testPool);
      deletionWorker = new DeletionWorkerService(deletionRepo, storage, logger, {
        retryBaseDelaySeconds: 0,
      });

      const regA = await request(app)
        .post("/auth/register")
        .set("Origin", ALLOWED_ORIGIN)
        .send({
          name: "Lifecycle Owner A",
          email: `life_a_${Date.now()}@example.com`,
          password: "LifecycleUserPass!123",
        });
      expect(regA.status).toBe(201);
      userACookie = extractSessionCookie(regA.headers["set-cookie"]);
      userAId = (regA.body as { user: { id: string } }).user.id;

      const regB = await request(app)
        .post("/auth/register")
        .set("Origin", ALLOWED_ORIGIN)
        .send({
          name: "Lifecycle Other B",
          email: `life_b_${Date.now()}@example.com`,
          password: "LifecycleUserPass!123",
        });
      expect(regB.status).toBe(201);
      userBCookie = extractSessionCookie(regB.headers["set-cookie"]);
    });

    afterAll(async () => {
      for (const key of createdStorageKeys) {
        await storage?.deleteObject(key).catch(() => undefined);
      }
      if (testPool) await testPool.end();
      if (adminPool) {
        await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName} WITH (FORCE)`);
        await adminPool.end();
      }
    });

    it("performs atomic replacement, preserves historical citation version, and switches retrieval to v2 only", async () => {
      const v1Text = "Codename Phoenix Legacy Architecture v1 baseline release summary.";
      const up = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .field("title", "Release Spec")
        .attach("file", Buffer.from(v1Text, "utf8"), {
          filename: "release_v1.txt",
          contentType: "text/plain",
        });
      expect(up.status).toBe(201);
      const uploaded = UploadDocumentResponseSchema.parse(up.body);
      const docId = uploaded.document.id;
      const v1Id = uploaded.document.latestVersion.id;

      await drainIngestionWorker();

      // Ask question against v1 so we get a citation pinned to v1
      const askV1Res = await request(app)
        .post("/api/rag/ask")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .send({
          documentIds: [docId],
          question: "What codename does Phoenix legacy baseline report?",
        });
      expect(askV1Res.status).toBe(200);
      const askV1 = RagAskResponseSchema.parse(askV1Res.body);
      expect(askV1.citations.length).toBeGreaterThan(0);
      const v1Citation = askV1.citations[0]!;
      expect(v1Citation.versionId).toBe(v1Id);
      expect(v1Citation.versionNumber).toBe(1);

      // Upload v2 replacement
      const v2Text = "Codename Aurora Upgraded Architecture v2 current production summary.";
      const rep = await request(app)
        .post(`/api/documents/${docId}/replace`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach("file", Buffer.from(v2Text, "utf8"), {
          filename: "release_v2.md",
          contentType: "text/markdown",
        });
      expect(rep.status).toBe(201);
      const replaced = ReplaceDocumentResponseSchema.parse(rep.body);
      const v2Id = replaced.version.id;
      expect(replaced.version.versionNumber).toBe(2);
      expect(replaced.version.isActive).toBe(false);

      // WHILE v2 is still pending, v1 MUST remain active & retrievable
      const midDetailRes = await request(app)
        .get(`/api/documents/${docId}`)
        .set("Cookie", userACookie);
      expect(midDetailRes.status).toBe(200);
      const midDetail = DocumentDetailResponseSchema.parse(midDetailRes.body);
      expect(midDetail.document.activeVersionId).toBe(v1Id);
      expect(midDetail.document.activeVersion?.versionNumber).toBe(1);
      expect(midDetail.document.latestVersion.id).toBe(v2Id);

      const midRetrieveRes = await request(app)
        .post("/api/rag/retrieve")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .send({ documentIds: [docId], question: "Phoenix legacy v1 codename" });
      expect(midRetrieveRes.status).toBe(200);
      const midRetrieve = RetrieveEvidenceResponseSchema.parse(midRetrieveRes.body);
      expect(midRetrieve.evidence.length).toBeGreaterThan(0);
      expect(midRetrieve.evidence.every((e) => e.versionId === v1Id)).toBe(true);

      // Process v2 to completion
      await drainIngestionWorker();

      // Now active version MUST atomically be v2, and v1 preserved in version history
      const versionsRes = await request(app)
        .get(`/api/documents/${docId}/versions`)
        .set("Cookie", userACookie);
      expect(versionsRes.status).toBe(200);
      const versions = DocumentVersionsResponseSchema.parse(versionsRes.body);
      expect(versions.activeVersionId).toBe(v2Id);
      expect(versions.versions).toHaveLength(2);
      expect(versions.versions.find((v) => v.id === v2Id)?.isActive).toBe(true);
      expect(versions.versions.find((v) => v.id === v1Id)?.isActive).toBe(false);

      // RAG retrieval uses ONLY active v2 and never mixes v1 chunks
      const afterRetrieveRes = await request(app)
        .post("/api/rag/retrieve")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .send({ documentIds: [docId], question: "Codename summary" });
      expect(afterRetrieveRes.status).toBe(200);
      const afterRetrieve = RetrieveEvidenceResponseSchema.parse(afterRetrieveRes.body);
      expect(afterRetrieve.evidence.length).toBeGreaterThan(0);
      expect(afterRetrieve.evidence.every((e) => e.versionId === v2Id)).toBe(true);
      expect(afterRetrieve.evidence.some((e) => e.content.includes("Aurora"))).toBe(true);
      expect(afterRetrieve.evidence.some((e) => e.content.includes("Phoenix"))).toBe(false);

      // Historical v1 citation MUST preserve v1 provenance and explicitly mark superseded
      const citeDetailRes = await request(app)
        .get(`/api/citations/${v1Citation.citationId!}`)
        .set("Cookie", userACookie);
      expect(citeDetailRes.status).toBe(200);
      const citeDetail = VerifiedCitationDetailSchema.parse(citeDetailRes.body);
      expect(citeDetail.versionId).toBe(v1Id);
      expect(citeDetail.versionNumber).toBe(1);
      expect(citeDetail.isActiveVersion).toBe(false);
      expect(citeDetail.versionStatusNote).toContain("v2");

      // Preview pinned to v1 shows v1 content, while default preview shows active v2 content
      const v1PreviewRes = await request(app)
        .get(`/api/documents/${docId}/preview?versionId=${v1Id}`)
        .set("Cookie", userACookie);
      const v1Preview = DocumentPreviewResponseSchema.parse(v1PreviewRes.body);
      expect(v1Preview.versionId).toBe(v1Id);
      expect(v1Preview.units[0]!.content).toContain("Phoenix");

      const defaultPreviewRes = await request(app)
        .get(`/api/documents/${docId}/preview`)
        .set("Cookie", userACookie);
      const defaultPreview = DocumentPreviewResponseSchema.parse(defaultPreviewRes.body);
      expect(defaultPreview.versionId).toBe(v2Id);
      expect(defaultPreview.units[0]!.content).toContain("Aurora");

      // Cross-user isolation check on replacement & version history
      const userBReplace = await request(app)
        .post(`/api/documents/${docId}/replace`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userBCookie)
        .attach("file", Buffer.from("Unauthorized replacement"), "hack.txt");
      expect(userBReplace.status).toBe(404);

      const userBVersions = await request(app)
        .get(`/api/documents/${docId}/versions`)
        .set("Cookie", userBCookie);
      expect(userBVersions.status).toBe(404);

      // Clean up document via durable deletion so no stray storage objects stay in RustFS
      const delRes = await request(app)
        .delete(`/api/documents/${docId}`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie);
      expect(delRes.status).toBe(202);
      await drainDeletionWorker();
    });

    it("preserves previous active version on extraction failure, embedding failure, and retries cleanly", async () => {
      const up = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .field("title", "Failure Guard Doc")
        .attach("file", Buffer.from("Codename Phoenix stable active v1 content.", "utf8"), {
          filename: "stable_v1.txt",
          contentType: "text/plain",
        });
      expect(up.status).toBe(201);
      const uploaded = UploadDocumentResponseSchema.parse(up.body);
      const docId = uploaded.document.id;
      const v1Id = uploaded.document.latestVersion.id;
      await drainIngestionWorker();

      // 1) Upload corrupted PDF as v2 -> passes upload magic-bytes check, then fails extraction asynchronously
      const badRep = await request(app)
        .post(`/api/documents/${docId}/replace`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach(
          "file",
          Buffer.from(
            "%PDF-1.4\nThis is a corrupted PDF body without valid xref objects.\n%%EOF\n",
            "utf8"
          ),
          {
            filename: "corrupt_v2.pdf",
            contentType: "application/pdf",
          }
        );
      expect(badRep.status).toBe(201);
      const badVerId = ReplaceDocumentResponseSchema.parse(badRep.body).version.id;
      await drainIngestionWorker();

      const afterExtractFailRes = await request(app)
        .get(`/api/documents/${docId}/versions`)
        .set("Cookie", userACookie);
      const afterExtractFail = DocumentVersionsResponseSchema.parse(afterExtractFailRes.body);
      expect(afterExtractFail.activeVersionId).toBe(v1Id);
      expect(afterExtractFail.versions.find((v) => v.id === v1Id)?.isActive).toBe(true);
      const v2Row = afterExtractFail.versions.find((v) => v.id === badVerId);
      expect(v2Row?.processingStage).toBe("failed");
      expect(v2Row?.isActive).toBe(false);

      // 2) Upload valid text as v3 while embedding provider fails -> indexing fails, v1 STILL preserved
      embeddingProvider.shouldFail = true;
      const embedFailRep = await request(app)
        .post(`/api/documents/${docId}/replace`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach("file", Buffer.from("Codename Aurora v3 candidate content.", "utf8"), {
          filename: "candidate_v3.txt",
          contentType: "text/plain",
        });
      expect(embedFailRep.status).toBe(201);
      const v3Id = ReplaceDocumentResponseSchema.parse(embedFailRep.body).version.id;
      await drainIngestionWorker();

      const afterEmbedFail = DocumentVersionsResponseSchema.parse(
        (await request(app).get(`/api/documents/${docId}/versions`).set("Cookie", userACookie)).body
      );
      expect(afterEmbedFail.activeVersionId).toBe(v1Id);
      expect(afterEmbedFail.versions.find((v) => v.id === v3Id)?.processingStage).toBe("failed");
      expect(afterEmbedFail.versions.find((v) => v.id === v3Id)?.embeddingStatus).toBe("failed");
      expect(afterEmbedFail.versions.find((v) => v.id === v3Id)?.isActive).toBe(false);

      // Active v1 stays retrievable in RAG
      const ragStillWorks = RetrieveEvidenceResponseSchema.parse(
        (
          await request(app)
            .post("/api/rag/retrieve")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .send({ documentIds: [docId], question: "Phoenix stable content" })
        ).body
      );
      expect(ragStillWorks.evidence.every((e) => e.versionId === v1Id)).toBe(true);

      // Recover embedding provider and retry v3 specifically -> now v3 activates atomically
      embeddingProvider.shouldFail = false;
      const retryV3 = await request(app)
        .post(`/api/documents/${docId}/versions/${v3Id}/retry`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie);
      expect(retryV3.status).toBe(200);
      await drainIngestionWorker();

      const afterRecover = DocumentVersionsResponseSchema.parse(
        (await request(app).get(`/api/documents/${docId}/versions`).set("Cookie", userACookie)).body
      );
      expect(afterRecover.activeVersionId).toBe(v3Id);
      expect(afterRecover.versions.find((v) => v.id === v3Id)?.isActive).toBe(true);
      expect(afterRecover.versions.find((v) => v.id === v1Id)?.isActive).toBe(false);

      // Cleanup
      await request(app)
        .delete(`/api/documents/${docId}`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie);
      await drainDeletionWorker();
    });

    it("serializes concurrent replacement attempts cleanly without corrupting active_version_id", async () => {
      const up = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .field("title", "Concurrency Doc")
        .attach("file", Buffer.from("Codename Phoenix v1 baseline.", "utf8"), "conc_v1.txt");
      const docId = UploadDocumentResponseSchema.parse(up.body).document.id;
      await drainIngestionWorker();

      // Fire 2 simultaneous replacement uploads
      const [repA, repB] = await Promise.all([
        request(app)
          .post(`/api/documents/${docId}/replace`)
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie)
          .attach("file", Buffer.from("Codename Aurora concurrent batch A.", "utf8"), "conc_a.txt"),
        request(app)
          .post(`/api/documents/${docId}/replace`)
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie)
          .attach("file", Buffer.from("Codename Zephyr concurrent batch B.", "utf8"), "conc_b.txt"),
      ]);

      expect(repA.status).toBe(201);
      expect(repB.status).toBe(201);

      const verNumA = ReplaceDocumentResponseSchema.parse(repA.body).version.versionNumber;
      const verNumB = ReplaceDocumentResponseSchema.parse(repB.body).version.versionNumber;
      expect(new Set([verNumA, verNumB])).toEqual(new Set([2, 3]));

      await drainIngestionWorker();

      // Verify exactly 1 active version exists in Postgres and matches documents.active_version_id = v3
      const activeDbRes = await testPool.query<{ id: string; version_number: number }>(
        `SELECT id, version_number FROM document_versions
         WHERE document_id = $1 AND user_id = $2 AND is_active = true`,
        [docId, userAId]
      );
      expect(activeDbRes.rows).toHaveLength(1);
      expect(activeDbRes.rows[0]!.version_number).toBe(3);

      const docRow = await testPool.query<{ active_version_id: string }>(
        `SELECT active_version_id FROM documents WHERE id = $1 AND user_id = $2`,
        [docId, userAId]
      );
      expect(docRow.rows[0]!.active_version_id).toBe(activeDbRes.rows[0]!.id);

      await request(app)
        .delete(`/api/documents/${docId}`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie);
      await drainDeletionWorker();
    });

    it("executes durable deletion across S3 + PostgreSQL, prevents retrieval immediately, handles duplicates, missing objects, and multi-doc references", async () => {
      // Create 2 documents and ask a multi-document question
      const doc1Up = UploadDocumentResponseSchema.parse(
        (
          await request(app)
            .post("/api/documents/upload")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .field("title", "Doc To Purge")
            .attach(
              "file",
              Buffer.from("PurgeTarget Phoenix confidential record v1.", "utf8"),
              "purge1.txt"
            )
        ).body
      );
      const doc1Id = doc1Up.document.id;

      const doc2Up = UploadDocumentResponseSchema.parse(
        (
          await request(app)
            .post("/api/documents/upload")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .field("title", "Survivor Doc")
            .attach(
              "file",
              Buffer.from("Aurora surviving production companion note.", "utf8"),
              "keep2.txt"
            )
        ).body
      );
      const doc2Id = doc2Up.document.id;

      await drainIngestionWorker();

      // Add a v2 to doc1 so deletion must purge MULTIPLE version objects in S3
      await request(app)
        .post(`/api/documents/${doc1Id}/replace`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach(
          "file",
          Buffer.from("PurgeTarget Aurora confidential record v2.", "utf8"),
          "purge2.txt"
        );
      await drainIngestionWorker();

      // Capture all storage_keys for doc1 before deletion
      const keysRes = await testPool.query<{ storage_key: string }>(
        `SELECT storage_key FROM document_versions WHERE document_id = $1 ORDER BY version_number ASC`,
        [doc1Id]
      );
      const doc1Keys = keysRes.rows.map((r) => r.storage_key);
      expect(doc1Keys).toHaveLength(2);
      for (const k of doc1Keys) {
        expect(await storage.headObject(k)).not.toBeNull();
      }

      // Create multi-document conversation referencing both doc1 & doc2
      const askMulti = RagAskResponseSchema.parse(
        (
          await request(app)
            .post("/api/rag/ask")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .send({
              documentIds: [doc1Id, doc2Id],
              question: "Summarize PurgeTarget Aurora record",
            })
        ).body
      );
      const convId = askMulti.conversationId;
      const chunkIdToWatch = askMulti.citations[0]!.chunkId;

      // Also manually delete v1's storage object out-of-band to verify graceful missing-object handling
      await storage.deleteObject(doc1Keys[0]!);

      // Cross-user delete must fail 404
      const userBDel = await request(app)
        .delete(`/api/documents/${doc1Id}`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userBCookie);
      expect(userBDel.status).toBe(404);

      // Duplicate/concurrent deletion request from Owner A
      const [delRes1, delRes2] = await Promise.all([
        request(app)
          .delete(`/api/documents/${doc1Id}`)
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie),
        request(app)
          .delete(`/api/documents/${doc1Id}`)
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie),
      ]);
      expect(delRes1.status).toBe(202);
      expect(delRes2.status).toBe(202);

      const parsedDel1 = DeleteDocumentResponseSchema.parse(delRes1.body);
      const parsedDel2 = DeleteDocumentResponseSchema.parse(delRes2.body);
      expect(parsedDel1.deletionJob.id).toBe(parsedDel2.deletionJob.id);
      expect(parsedDel1.status).toBe("pending");

      // IMMEDIATELY after DELETE (even BEFORE cleanup worker runs): retrieval, preview, download, URL, verify MUST reject
      expect(
        (await request(app).get(`/api/documents/${doc1Id}`).set("Cookie", userACookie)).status
      ).toBe(404);
      expect(
        (await request(app).get(`/api/documents/${doc1Id}/download`).set("Cookie", userACookie))
          .status
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(`/api/documents/${doc1Id}/download?mode=url`)
            .set("Cookie", userACookie)
        ).status
      ).toBe(404);
      expect(
        (await request(app).get(`/api/documents/${doc1Id}/preview`).set("Cookie", userACookie))
          .status
      ).toBe(404);
      expect(
        (
          await request(app)
            .post("/api/rag/retrieve")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .send({ documentIds: [doc1Id], question: "PurgeTarget" })
        ).status
      ).toBe(404);

      // Unfiltered retrieve (all active docs) MUST also exclude quarantined doc1 immediately
      const globalRetrieve = RetrieveEvidenceResponseSchema.parse(
        (
          await request(app)
            .post("/api/rag/retrieve")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .send({ question: "PurgeTarget" })
        ).body
      );
      expect(globalRetrieve.evidence.some((e) => e.documentId === doc1Id)).toBe(false);

      // Verify citation check explicitly rejects chunk belonging to quarantined/deleted document
      const verifyDeletedChunk = VerifyCitationResponseSchema.parse(
        (
          await request(app)
            .post("/api/citations/verify")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .send({ chunkId: chunkIdToWatch, documentId: doc1Id, requireActiveVersion: true })
        ).body
      );
      expect(verifyDeletedChunk.valid).toBe(false);

      // Execute deletion cleanup worker
      await drainDeletionWorker();

      // Verify S3 objects are all physically gone
      for (const k of doc1Keys) {
        expect(await storage.headObject(k)).toBeNull();
      }

      // Verify DB rows (documents, versions, extracted units, chunks, processing_jobs, citations) are completely removed
      const remainingDoc = await testPool.query(`SELECT id FROM documents WHERE id = $1`, [doc1Id]);
      const remainingVers = await testPool.query(
        `SELECT id FROM document_versions WHERE document_id = $1`,
        [doc1Id]
      );
      const remainingUnits = await testPool.query(
        `SELECT id FROM document_extracted_units WHERE document_id = $1`,
        [doc1Id]
      );
      const remainingChunks = await testPool.query(
        `SELECT id FROM document_chunks WHERE document_id = $1`,
        [doc1Id]
      );
      const remainingCites = await testPool.query(
        `SELECT id FROM citations WHERE document_id = $1`,
        [doc1Id]
      );
      const convRow = await testPool.query<{ selected_document_ids: string[] }>(
        `SELECT selected_document_ids FROM conversations WHERE id = $1`,
        [convId]
      );

      expect(remainingDoc.rows).toHaveLength(0);
      expect(remainingVers.rows).toHaveLength(0);
      expect(remainingUnits.rows).toHaveLength(0);
      expect(remainingChunks.rows).toHaveLength(0);
      expect(remainingCites.rows).toHaveLength(0);
      expect(convRow.rows[0]!.selected_document_ids).toEqual([doc2Id]);

      // Verify deletion job audit record shows completed & survives hard-delete
      const jobDetail = DeletionJobSummarySchema.parse(
        (
          await request(app)
            .get(`/api/documents/deletions/${parsedDel1.deletionJob.id}`)
            .set("Cookie", userACookie)
        ).body
      );
      expect(jobDetail.status).toBe("completed");
      expect(jobDetail.remainingStorageObjects).toBe(0);
      expect(jobDetail.storageCleanedAt).not.toBeNull();
      expect(jobDetail.completedAt).not.toBeNull();

      // Duplicate DELETE after permanent cleanup returns idempotent completed status for owner, 404 for User B
      const postCleanupDup = DeleteDocumentResponseSchema.parse(
        (
          await request(app)
            .delete(`/api/documents/${doc1Id}`)
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
        ).body
      );
      expect(postCleanupDup.status).toBe("completed");
      expect(postCleanupDup.alreadyQueued).toBe(true);

      const postCleanupUserB = await request(app)
        .delete(`/api/documents/${doc1Id}`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userBCookie);
      expect(postCleanupUserB.status).toBe(404);

      // User B cannot see User A's deletion jobs
      const userBJobs = DeletionJobListResponseSchema.parse(
        (await request(app).get("/api/documents/deletions").set("Cookie", userBCookie)).body
      );
      expect(userBJobs.jobs.some((j) => j.id === parsedDel1.deletionJob.id)).toBe(false);

      // Cleanup doc2
      await request(app)
        .delete(`/api/documents/${doc2Id}`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie);
      await drainDeletionWorker();
    });

    it("retries failed storage cleanup, recovers stale locks on worker restart, and refuses DB deletion until storage succeeds", async () => {
      const up = UploadDocumentResponseSchema.parse(
        (
          await request(app)
            .post("/api/documents/upload")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .field("title", "Retry Cleanup Doc")
            .attach("file", Buffer.from("RetryCleanup Aurora content.", "utf8"), "retry_del.txt")
        ).body
      );
      const docId = up.document.id;
      await drainIngestionWorker();

      const keyRow = await testPool.query<{ storage_key: string }>(
        `SELECT storage_key FROM document_versions WHERE document_id = $1 LIMIT 1`,
        [docId]
      );
      const targetKey = keyRow.rows[0]!.storage_key;
      createdStorageKeys.push(targetKey);

      const delRes = DeleteDocumentResponseSchema.parse(
        (
          await request(app)
            .delete(`/api/documents/${docId}`)
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
        ).body
      );
      const jobId = delRes.deletionJob.id;

      // Simulate storage outage for first 5 attempts to exhaust max_attempts=5
      let failDelete = true;
      const flakyStorage: StorageProvider = {
        providerName: storage.providerName,
        ensureBucketExists: () => storage.ensureBucketExists(),
        putObject: (input) => storage.putObject(input),
        getObjectStream: (key) => storage.getObjectStream(key),
        headObject: (key) => storage.headObject(key),
        getSignedDownloadUrl: (key, f, ttl) => storage.getSignedDownloadUrl(key, f, ttl),
        deleteObject: async (key) => {
          if (failDelete) {
            throw new Error("Simulated S3 503 outage during deletion");
          }
          return storage.deleteObject(key);
        },
      };

      const flakyWorker = new DeletionWorkerService(deletionRepo, flakyStorage, logger, {
        retryBaseDelaySeconds: 0,
      });

      // Attempt 1 -> scheduled retry (pending), DB document record MUST still exist while storage failed
      await flakyWorker.processNextJob();
      const afterAttempt1 = await testPool.query<{ status: string; retry_count: number }>(
        `SELECT status, retry_count FROM deletion_jobs WHERE id = $1`,
        [jobId]
      );
      expect(afterAttempt1.rows[0]!.status).toBe("pending");
      expect(afterAttempt1.rows[0]!.retry_count).toBe(1);
      expect(
        (await testPool.query(`SELECT id FROM documents WHERE id = $1`, [docId])).rows
      ).toHaveLength(1);

      // Simulate worker crash & stale lock recovery while status='processing'
      await testPool.query(
        `UPDATE deletion_jobs
         SET status = 'processing',
             locked_at = NOW() - INTERVAL '10 minutes',
             locked_by = 'crashed_worker'
         WHERE id = $1`,
        [jobId]
      );
      await flakyWorker.recoverStaleJobs(300);
      const afterRecover = await testPool.query<{ status: string; retry_count: number }>(
        `SELECT status, retry_count FROM deletion_jobs WHERE id = $1`,
        [jobId]
      );
      expect(afterRecover.rows[0]!.status).toBe("pending");
      expect(afterRecover.rows[0]!.retry_count).toBe(2);

      // Drain remaining failed attempts until exhausted -> status = 'failed'
      await drainDeletionWorker(flakyWorker);
      const afterExhaust = await testPool.query<{
        status: string;
        retry_count: number;
        error_message: string;
      }>(`SELECT status, retry_count, error_message FROM deletion_jobs WHERE id = $1`, [jobId]);
      expect(afterExhaust.rows[0]!.status).toBe("failed");
      expect(afterExhaust.rows[0]!.retry_count).toBe(5);
      expect(afterExhaust.rows[0]!.error_message).toContain("Simulated S3 503 outage");

      // Storage object and DB document still intact (awaiting successful cleanup)
      expect(await storage.headObject(targetKey)).not.toBeNull();
      expect(
        (await testPool.query(`SELECT id FROM documents WHERE id = $1`, [docId])).rows
      ).toHaveLength(1);

      // User B cannot retry User A's deletion job
      const userBRetry = await request(app)
        .post(`/api/documents/deletions/${jobId}/retry`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userBCookie);
      expect(userBRetry.status).toBe(404);

      // Restore storage health, Owner A retries deletion cleanup -> succeeds completely
      failDelete = false;
      const retryRes = await request(app)
        .post(`/api/documents/deletions/${jobId}/retry`)
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie);
      expect(retryRes.status).toBe(202);

      await drainDeletionWorker(flakyWorker);

      expect(await storage.headObject(targetKey)).toBeNull();
      expect(
        (await testPool.query(`SELECT id FROM documents WHERE id = $1`, [docId])).rows
      ).toHaveLength(0);
      const finalJob = DeletionJobSummarySchema.parse(
        (await request(app).get(`/api/documents/deletions/${jobId}`).set("Cookie", userACookie))
          .body
      );
      expect(finalJob.status).toBe("completed");
    });

    it("handles concurrent deletion and replacement without leaving orphaned objects or corrupt state", async () => {
      const up = UploadDocumentResponseSchema.parse(
        (
          await request(app)
            .post("/api/documents/upload")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Cookie", userACookie)
            .field("title", "Race Guard Doc")
            .attach("file", Buffer.from("Race Guard v1 baseline text.", "utf8"), "race_v1.txt")
        ).body
      );
      const docId = up.document.id;
      await drainIngestionWorker();

      // Snapshot initial storage key
      const initialKey = (
        await testPool.query<{ storage_key: string }>(
          `SELECT storage_key FROM document_versions WHERE document_id = $1`,
          [docId]
        )
      ).rows[0]!.storage_key;
      createdStorageKeys.push(initialKey);

      const [delOutcome, repOutcome] = await Promise.all([
        request(app)
          .delete(`/api/documents/${docId}`)
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie),
        request(app)
          .post(`/api/documents/${docId}/replace`)
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie)
          .attach("file", Buffer.from("Concurrent v2 replacement.", "utf8"), "race_v2.txt"),
      ]);

      expect([200, 202]).toContain(delOutcome.status);
      // Replace either succeeded before delete (201, so both v1 & v2 keys queued for deletion)
      // OR detected concurrent deletion and rolled back cleanly (404 / 409)
      expect([201, 404, 409]).toContain(repOutcome.status);

      await drainDeletionWorker();

      // Regardless of race winner, document MUST end up deleted and initial S3 key gone
      expect(await storage.headObject(initialKey)).toBeNull();
      expect(
        (await testPool.query(`SELECT id FROM documents WHERE id = $1`, [docId])).rows
      ).toHaveLength(0);
    });
  }
);
