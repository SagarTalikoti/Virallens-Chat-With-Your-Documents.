import crypto from "node:crypto";
import path from "node:path";
import {
  DocumentUnitsResponseSchema,
  RetryExtractionResponseSchema,
  UploadDocumentResponseSchema,
} from "@virallens/shared";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { runMigrations } from "../../db/migrator.js";
import { checkDatabaseHealth, createDatabasePool } from "../../lib/db.js";
import { createLogger } from "../../lib/logger.js";
import { S3StorageProvider } from "../storage/s3-storage.service.js";
import type { StorageProvider } from "../storage/storage.types.js";
import { IngestionRepository } from "./ingestion.repo.js";
import { IngestionWorkerService } from "./ingestion-worker.service.js";
import { createDefaultExtractorRegistry } from "./registry.js";
import type { ExtractionLimits } from "./types.js";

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
  if (!match) {
    throw new Error(`Missing ${COOKIE_NAME} cookie`);
  }
  return match.split(";")[0]!;
}

function buildSimplePdf(text: string): Buffer {
  const escaped = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const streamOps = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objs = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n`,
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
    `4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamOps, "utf8")} >>\nstream\n${streamOps}\nendstream\nendobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

function makeEmptyPdf(): Buffer {
  const objs = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`,
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

describe.skipIf(!RUN_DB_TESTS)("Stage 6 ingestion worker, persistence, retries & isolation", () => {
  const testDbName = `virallens_worker_test_${Date.now()}`;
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
  let worker: IngestionWorkerService;
  let app: Express;
  let userACookie: string;
  let userBCookie: string;
  let userAId: string;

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
    const registry = createDefaultExtractorRegistry({ ocrProvider: null });
    worker = new IngestionWorkerService(ingestionRepo, storage, registry, logger, { limits });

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
      .send({ name: "Worker Alice", email: "alice-worker@example.com", password: "Password123" });
    userACookie = extractSessionCookie(regA.headers["set-cookie"]);
    userAId = (regA.body as { user: { id: string } }).user.id;

    const regB = await request(app)
      .post("/auth/register")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ name: "Worker Bob", email: "bob-worker@example.com", password: "Password123" });
    userBCookie = extractSessionCookie(regB.headers["set-cookie"]);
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

  it("processes queued uploads, persists units with provenance, isolates failures & enforces user isolation", async () => {
    // 1. User A uploads a scanned/empty PDF (should fail extraction)
    const scannedUpload = await request(app)
      .post("/api/documents/upload")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", userACookie)
      .attach("file", makeEmptyPdf(), { filename: "scanned.pdf", contentType: "application/pdf" });
    expect(scannedUpload.status).toBe(201);
    const scannedDoc = UploadDocumentResponseSchema.parse(scannedUpload.body);

    // 2. User B uploads a valid PDF and a CSV (must succeed even though User A's job failed!)
    const bobPdfUpload = await request(app)
      .post("/api/documents/upload")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", userBCookie)
      .attach(
        "file",
        buildSimplePdf(
          "Bob Quarterly Earnings Report Q1 2026: Revenue reached $99,500 across enterprise accounts."
        ),
        {
          filename: "bob-q1.pdf",
          contentType: "application/pdf",
        }
      );
    expect(bobPdfUpload.status).toBe(201);
    const bobDoc = UploadDocumentResponseSchema.parse(bobPdfUpload.body);

    const bobCsvUpload = await request(app)
      .post("/api/documents/upload")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", userBCookie)
      .attach("file", Buffer.from("metric,value\nARR,1200000\n"), {
        filename: "arr.csv",
        contentType: "text/csv",
      });
    expect(bobCsvUpload.status).toBe(201);
    const bobCsvDoc = UploadDocumentResponseSchema.parse(bobCsvUpload.body);

    const keys = await testPool.query<{ storage_key: string }>(
      `SELECT storage_key FROM document_versions`
    );
    for (const r of keys.rows) uploadedKeys.push(r.storage_key);

    // Drain queue via worker
    while (await worker.processNextJob()) {
      // continue until empty
    }

    // Scanned PDF must be failed, never ready
    const scannedStatus = await request(app)
      .get(`/api/documents/${scannedDoc.document.id}/status`)
      .set("Cookie", userACookie);
    expect(scannedStatus.status).toBe(200);
    expect(scannedStatus.body).toMatchObject({
      processingStage: "failed",
      extractionStatus: "failed",
    });
    expect((scannedStatus.body as { errorMessage: string }).errorMessage).toContain(
      "Scanned or image-only PDF"
    );

    // Bob's PDF & CSV must both succeed
    const bobUnitsRes = await request(app)
      .get(`/api/documents/${bobDoc.document.id}/units`)
      .set("Cookie", userBCookie);
    expect(bobUnitsRes.status).toBe(200);
    const bobUnits = DocumentUnitsResponseSchema.parse(bobUnitsRes.body);
    expect(bobUnits.extractionStatus).toBe("succeeded");
    expect(bobUnits.units[0]?.content).toContain("Bob Quarterly Earnings");
    expect(bobUnits.units[0]?.sourceLocation).toEqual({ kind: "page", pageNumber: 1 });

    const bobCsvUnitsRes = await request(app)
      .get(`/api/documents/${bobCsvDoc.document.id}/units`)
      .set("Cookie", userBCookie);
    expect(bobCsvUnitsRes.status).toBe(200);
    const bobCsvUnits = DocumentUnitsResponseSchema.parse(bobCsvUnitsRes.body);
    expect(bobCsvUnits.units[0]?.tables?.[0]?.headers).toEqual(["metric", "value"]);

    // Cross-user isolation: Alice cannot read Bob's extracted units or retry Bob's doc
    expect(
      (
        await request(app)
          .get(`/api/documents/${bobDoc.document.id}/units`)
          .set("Cookie", userACookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/documents/${bobDoc.document.id}/retry`)
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie)
      ).status
    ).toBe(404);

    // Alice can retry her failed scanned PDF; duplicate retry is rejected with 409
    const retryRes = await request(app)
      .post(`/api/documents/${scannedDoc.document.id}/retry`)
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", userACookie);
    expect(retryRes.status).toBe(200);
    expect(RetryExtractionResponseSchema.parse(retryRes.body).status).toBe("pending");

    const dupRetryRes = await request(app)
      .post(`/api/documents/${scannedDoc.document.id}/retry`)
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", userACookie);
    expect(dupRetryRes.status).toBe(409);
  });

  it("handles transient retries, stale lock recovery, unsupported formats, and version isolation", async () => {
    // 1. Unsupported format (.xls) marks extraction_status = 'unsupported'
    const xlsDocId = crypto.randomUUID();
    const xlsVerId = crypto.randomUUID();
    const sha = crypto.createHash("sha256").update("xls").digest("hex");
    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Legacy XLS', 'legacy.xls')`,
      [xlsDocId, userAId]
    );
    await testPool.query(
      `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type, file_extension, detected_format, format_category, file_size_bytes, sha256)
       VALUES ($1, $2, $3, 1, $4, 'application/vnd.ms-excel', 'application/vnd.ms-excel', 'xls', 'xls', 'spreadsheet', 512, $5)`,
      [xlsVerId, xlsDocId, userAId, `users/${userAId}/${xlsDocId}/v1.xls`, sha]
    );
    await testPool.query(
      `INSERT INTO processing_jobs (document_id, version_id, user_id, status) VALUES ($1, $2, $3, 'pending')`,
      [xlsDocId, xlsVerId, userAId]
    );

    // Drain any queued jobs from previous test first
    while (await worker.processNextJob()) {
      // drain
    }

    const xlsStatus = await testPool.query<{ processing_stage: string; extraction_status: string }>(
      `SELECT processing_stage, extraction_status FROM document_versions WHERE id = $1`,
      [xlsVerId]
    );
    expect(xlsStatus.rows[0]).toEqual({
      processing_stage: "failed",
      extraction_status: "unsupported",
    });

    // 2. Transient storage error schedules retry instead of immediate permanent failure
    const failingStorage: StorageProvider = {
      providerName: "flaky-test",
      ensureBucketExists: () => Promise.resolve(),
      putObject: () => Promise.resolve(),
      headObject: () => Promise.resolve(null),
      getSignedDownloadUrl: () => Promise.resolve(""),
      deleteObject: () => Promise.resolve(),
      getObjectStream: () => {
        const err = new Error("Connection reset") as Error & { code: string };
        err.code = "ECONNRESET";
        return Promise.reject(err);
      },
    };
    const flakyWorker = new IngestionWorkerService(
      ingestionRepo,
      failingStorage,
      createDefaultExtractorRegistry({ ocrProvider: null }),
      logger,
      { limits }
    );

    const retryDocId = crypto.randomUUID();
    const retryVerId = crypto.randomUUID();
    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Flaky Doc', 'flaky.txt')`,
      [retryDocId, userAId]
    );
    await testPool.query(
      `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type, file_extension, detected_format, format_category, file_size_bytes, sha256)
       VALUES ($1, $2, $3, 1, $4, 'text/plain', 'text/plain', 'txt', 'txt', 'document', 128, $5)`,
      [retryVerId, retryDocId, userAId, `users/${userAId}/${retryDocId}/v1.txt`, sha]
    );
    const jobIns = await testPool.query<{ id: string }>(
      `INSERT INTO processing_jobs (document_id, version_id, user_id, status, max_attempts) VALUES ($1, $2, $3, 'pending', 3) RETURNING id`,
      [retryDocId, retryVerId, userAId]
    );

    expect(await flakyWorker.processNextJob()).toBe(true);
    const jobAfterTransient = await testPool.query<{ status: string; retry_count: number }>(
      `SELECT status, retry_count FROM processing_jobs WHERE id = $1`,
      [jobIns.rows[0]!.id]
    );
    expect(jobAfterTransient.rows[0]).toEqual({ status: "pending", retry_count: 1 });

    // 3. Stale worker lock recovery
    await testPool.query(
      `UPDATE processing_jobs SET status = 'processing', locked_at = NOW() - INTERVAL '10 minutes', locked_by = 'dead-worker' WHERE id = $1`,
      [jobIns.rows[0]!.id]
    );
    await worker.recoverStaleJobs(60);
    const recoveredJob = await testPool.query<{
      status: string;
      retry_count: number;
      locked_by: string | null;
    }>(`SELECT status, retry_count, locked_by FROM processing_jobs WHERE id = $1`, [
      jobIns.rows[0]!.id,
    ]);
    expect(recoveredJob.rows[0]).toEqual({ status: "pending", retry_count: 2, locked_by: null });

    // 4. Version isolation: v1 and v2 extracted units stay completely separated
    const vDocId = crypto.randomUUID();
    const v1Id = crypto.randomUUID();
    const v2Id = crypto.randomUUID();
    const v1Key = `users/${userAId}/${vDocId}/v1.txt`;
    const v2Key = `users/${userAId}/${vDocId}/v2.txt`;
    uploadedKeys.push(v1Key, v2Key);
    await storage.putObject({
      key: v1Key,
      body: Buffer.from("Version ONE isolated text"),
      contentType: "text/plain",
      contentLength: 25,
    });
    await storage.putObject({
      key: v2Key,
      body: Buffer.from("Version TWO isolated text"),
      contentType: "text/plain",
      contentLength: 25,
    });

    await testPool.query(
      `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Versioned', 'notes.txt')`,
      [vDocId, userAId]
    );
    await testPool.query(
      `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type, file_extension, detected_format, format_category, file_size_bytes, sha256)
       VALUES
       ($1, $2, $3, 1, $4, 'text/plain', 'text/plain', 'txt', 'txt', 'document', 25, $6),
       ($5, $2, $3, 2, $7, 'text/plain', 'text/plain', 'txt', 'txt', 'document', 25, $6)`,
      [v1Id, vDocId, userAId, v1Key, v2Id, sha, v2Key]
    );
    await testPool.query(
      `INSERT INTO processing_jobs (document_id, version_id, user_id, status) VALUES ($1, $2, $3, 'pending'), ($1, $4, $3, 'pending')`,
      [vDocId, v1Id, userAId, v2Id]
    );

    // Clear the simulated flaky job so worker drains v1 & v2 cleanly
    await testPool.query(`DELETE FROM processing_jobs WHERE id = $1`, [jobIns.rows[0]!.id]);
    while (await worker.processNextJob()) {
      // drain
    }

    const v1Units = await testPool.query<{ content: string }>(
      `SELECT content FROM document_extracted_units WHERE version_id = $1`,
      [v1Id]
    );
    const v2Units = await testPool.query<{ content: string }>(
      `SELECT content FROM document_extracted_units WHERE version_id = $1`,
      [v2Id]
    );
    expect(v1Units.rows[0]?.content).toContain("Version ONE");
    expect(v1Units.rows[0]?.content).not.toContain("Version TWO");
    expect(v2Units.rows[0]?.content).toContain("Version TWO");
    expect(v2Units.rows[0]?.content).not.toContain("Version ONE");
  });
});
