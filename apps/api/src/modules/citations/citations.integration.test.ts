import crypto from "node:crypto";
import path from "node:path";
import {
  DocumentPreviewResponseSchema,
  MessageCitationsResponseSchema,
  VerifiedCitationDetailSchema,
  VerifyCitationResponseSchema,
} from "@virallens/shared";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { runMigrations } from "../../db/migrator.js";
import { checkDatabaseHealth, createDatabasePool } from "../../lib/db.js";
import { createLogger } from "../../lib/logger.js";
import { formatVectorForPg } from "../embeddings/embedding-utils.js";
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

function makeUnitVec(): string {
  const vec = new Array<number>(1536).fill(0);
  vec[0] = 1;
  return formatVectorForPg(vec, 1536);
}

describe.skipIf(!RUN_DB_TESTS)(
  "Stage 9 Citation Verification, Version Safety & Safe Preview",
  () => {
    const testDbName = `virallens_cite_test_${Date.now()}`;
    const migrationsDir = path.resolve(import.meta.dirname, "../../../migrations");
    const logger = createLogger("silent");
    const uploadedKeys: string[] = [];

    let adminPool: Pool;
    let testPool: Pool;
    let storage: S3StorageProvider;
    let app: Express;
    let aliceCookie: string;
    let bobCookie: string;
    let aliceId: string;

    let docId: string;
    let v1Id: string;
    let v2Id: string;
    let v1ChunkId: string;
    let v2ChunkId: string;
    let messageId: string;
    let historicalV1CitationId: string;
    let activeV2CitationId: string;
    let htmlDocId: string;
    let deletedDocId: string;
    let deletedChunkId: string;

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
            maxUploadBytes: 5 * 1024 * 1024,
            maxArchiveUncompressedBytes: 10 * 1024 * 1024,
            maxArchiveEntries: 500,
            maxCompressionRatio: 100,
          },
          signedUrlTtlSeconds: 120,
          uploadRateLimitMax: 50,
        },
      });

      const regA = await request(app)
        .post("/auth/register")
        .set("Origin", ALLOWED_ORIGIN)
        .send({ name: "Cite Alice", email: "alice-cite@example.com", password: "Password123" });
      aliceCookie = extractSessionCookie(regA.headers["set-cookie"]);
      aliceId = (regA.body as { user: { id: string } }).user.id;

      const regB = await request(app)
        .post("/auth/register")
        .set("Origin", ALLOWED_ORIGIN)
        .send({ name: "Cite Bob", email: "bob-cite@example.com", password: "Password123" });
      bobCookie = extractSessionCookie(regB.headers["set-cookie"]);

      // Seed PDF v1 (inactive historical) and v2 (active) in S3 + DB
      docId = crypto.randomUUID();
      v1Id = crypto.randomUUID();
      v2Id = crypto.randomUUID();
      const v1Key = `users/${aliceId}/documents/${docId}/${v1Id}.pdf`;
      const v2Key = `users/${aliceId}/documents/${docId}/${v2Id}.pdf`;
      uploadedKeys.push(v1Key, v2Key);

      const v1Bytes = Buffer.from("%PDF-1.4\n% v1 binary payload", "utf8");
      const v2Bytes = Buffer.from("%PDF-1.4\n% v2 binary payload", "utf8");
      await storage.putObject({
        key: v1Key,
        body: v1Bytes,
        contentType: "application/pdf",
        contentLength: v1Bytes.length,
      });
      await storage.putObject({
        key: v2Key,
        body: v2Bytes,
        contentType: "application/pdf",
        contentLength: v2Bytes.length,
      });

      await testPool.query(
        `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'Service Terms', 'terms.pdf')`,
        [docId, aliceId]
      );
      const sha = crypto.createHash("sha256").update("pdf").digest("hex");
      await testPool.query(
        `INSERT INTO document_versions (
         id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type,
         file_extension, detected_format, format_category, file_size_bytes, sha256,
         processing_stage, extraction_status, embedding_status, is_active, ready_at
       ) VALUES
       ($1, $3, $4, 1, $5, 'application/pdf', 'application/pdf', 'pdf', 'pdf', 'document', $7, $8, 'ready', 'succeeded', 'succeeded', false, NOW()),
       ($2, $3, $4, 2, $6, 'application/pdf', 'application/pdf', 'pdf', 'pdf', 'document', $7, $8, 'ready', 'succeeded', 'succeeded', true, NOW())`,
        [v1Id, v2Id, docId, aliceId, v1Key, v2Key, v1Bytes.length, sha]
      );
      await testPool.query(`UPDATE documents SET active_version_id = $1 WHERE id = $2`, [
        v2Id,
        docId,
      ]);

      await testPool.query(
        `INSERT INTO document_extracted_units (document_id, version_id, user_id, unit_index, content_type, content, source_location, source_label)
       VALUES
       ($1, $2, $4, 0, 'text', 'Historical v1 warranty is 12 months.', '{"kind":"page","pageNumber":2}'::jsonb, 'Page 2'),
       ($1, $3, $4, 0, 'text', 'Updated v2 warranty is 36 months.', '{"kind":"page","pageNumber":3}'::jsonb, 'Page 3')`,
        [docId, v1Id, v2Id, aliceId]
      );

      const c1 = await testPool.query<{ id: string }>(
        `INSERT INTO document_chunks (
         document_id, version_id, user_id, chunk_index, page_number, content, content_hash, token_count,
         source_location, source_label, embedding_status, embedding_dimensions, embedding
       ) VALUES ($1, $2, $3, 0, 2, 'Historical v1 warranty is 12 months.', $4, 10, '{"kind":"page","pageNumber":2}'::jsonb, 'Page 2', 'completed', 1536, $5::vector) RETURNING id`,
        [docId, v1Id, aliceId, sha, makeUnitVec()]
      );
      v1ChunkId = c1.rows[0]!.id;

      const c2 = await testPool.query<{ id: string }>(
        `INSERT INTO document_chunks (
         document_id, version_id, user_id, chunk_index, page_number, content, content_hash, token_count,
         source_location, source_label, embedding_status, embedding_dimensions, embedding
       ) VALUES ($1, $2, $3, 0, 3, 'Updated v2 warranty is 36 months.', $4, 10, '{"kind":"page","pageNumber":3}'::jsonb, 'Page 3', 'completed', 1536, $5::vector) RETURNING id`,
        [docId, v2Id, aliceId, sha, makeUnitVec()]
      );
      v2ChunkId = c2.rows[0]!.id;

      const convRes = await testPool.query<{ id: string }>(
        `INSERT INTO conversations (user_id, document_id, selected_document_ids, title)
       VALUES ($1, $2, ARRAY[$2]::uuid[], 'Terms Check') RETURNING id`,
        [aliceId, docId]
      );
      const convId = convRes.rows[0]!.id;

      const msgRes = await testPool.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, user_id, role, content, evidence_status, insufficient_evidence, model)
       VALUES ($1, $2, 'assistant', 'Answer citing historical [1] and active [2].', 'sufficient', false, 'gpt-4.1-mini') RETURNING id`,
        [convId, aliceId]
      );
      messageId = msgRes.rows[0]!.id;

      const citeV1 = await testPool.query<{ id: string }>(
        `INSERT INTO citations (message_id, chunk_id, document_id, version_id, user_id, citation_number, page_number, excerpt, source_location, source_label, score)
       VALUES ($1, $2, $3, $4, $5, 1, 2, 'Historical v1 warranty is 12 months.', '{"kind":"page","pageNumber":2}'::jsonb, 'Page 2', 0.88) RETURNING id`,
        [messageId, v1ChunkId, docId, v1Id, aliceId]
      );
      historicalV1CitationId = citeV1.rows[0]!.id;

      const citeV2 = await testPool.query<{ id: string }>(
        `INSERT INTO citations (message_id, chunk_id, document_id, version_id, user_id, citation_number, page_number, excerpt, source_location, source_label, score)
       VALUES ($1, $2, $3, $4, $5, 2, 3, 'Updated v2 warranty is 36 months.', '{"kind":"page","pageNumber":3}'::jsonb, 'Page 3', 0.94) RETURNING id`,
        [messageId, v2ChunkId, docId, v2Id, aliceId]
      );
      activeV2CitationId = citeV2.rows[0]!.id;

      // Seed HTML document (must block /content inline HTML streaming!)
      htmlDocId = crypto.randomUUID();
      const htmlVerId = crypto.randomUUID();
      const htmlKey = `users/${aliceId}/documents/${htmlDocId}/${htmlVerId}.html`;
      uploadedKeys.push(htmlKey);
      const htmlBytes = Buffer.from(
        "<html><body><script>alert(1)</script><p>Safe text</p></body></html>"
      );
      await storage.putObject({
        key: htmlKey,
        body: htmlBytes,
        contentType: "text/html",
        contentLength: htmlBytes.length,
      });
      await testPool.query(
        `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, $2, 'HTML Notice', 'notice.html')`,
        [htmlDocId, aliceId]
      );
      await testPool.query(
        `INSERT INTO document_versions (
         id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type,
         file_extension, detected_format, format_category, file_size_bytes, sha256,
         processing_stage, extraction_status, embedding_status, is_active, ready_at
       ) VALUES ($1, $2, $3, 1, $4, 'text/html', 'text/html', 'html', 'html', 'web_data', $5, $6, 'ready', 'succeeded', 'succeeded', true, NOW())`,
        [htmlVerId, htmlDocId, aliceId, htmlKey, htmlBytes.length, sha]
      );
      await testPool.query(
        `INSERT INTO document_extracted_units (document_id, version_id, user_id, unit_index, content_type, content, source_location, source_label)
       VALUES ($1, $2, $3, 0, 'text', 'Safe text', '{"kind":"structured_text","pathOrHeading":"body"}'::jsonb, 'Body')`,
        [htmlDocId, htmlVerId, aliceId]
      );

      // Seed soft-deleted document + chunk
      deletedDocId = crypto.randomUUID();
      const delVerId = crypto.randomUUID();
      await testPool.query(
        `INSERT INTO documents (id, user_id, title, original_filename, deleted_at) VALUES ($1, $2, 'Deleted Doc', 'del.pdf', NOW())`,
        [deletedDocId, aliceId]
      );
      await testPool.query(
        `INSERT INTO document_versions (
         id, document_id, user_id, version_number, storage_key, mime_type, detected_mime_type,
         file_extension, detected_format, format_category, file_size_bytes, sha256,
         processing_stage, extraction_status, embedding_status, is_active, ready_at
       ) VALUES ($1, $2, $3, 1, $4, 'application/pdf', 'application/pdf', 'pdf', 'pdf', 'document', 100, $5, 'ready', 'succeeded', 'succeeded', true, NOW())`,
        [delVerId, deletedDocId, aliceId, `users/${aliceId}/del.pdf`, sha]
      );
      const delChunk = await testPool.query<{ id: string }>(
        `INSERT INTO document_chunks (
         document_id, version_id, user_id, chunk_index, page_number, content, content_hash, token_count,
         source_location, source_label, embedding_status, embedding_dimensions, embedding
       ) VALUES ($1, $2, $3, 0, 1, 'Deleted content', $4, 5, '{"kind":"page","pageNumber":1}'::jsonb, 'Page 1', 'completed', 1536, $5::vector) RETURNING id`,
        [deletedDocId, delVerId, aliceId, sha, makeUnitVec()]
      );
      deletedChunkId = delChunk.rows[0]!.id;
    });

    afterAll(async () => {
      for (const key of uploadedKeys) {
        await storage.deleteObject(key).catch(() => undefined);
      }
      if (testPool) await testPool.end();
      if (adminPool) {
        await adminPool.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [testDbName]
        );
        await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
        await adminPool.end();
      }
    });

    it("verifies citations against DB, preserves historical version refs without rewriting, and enforces user isolation", async () => {
      // 1. Active v2 citation verified
      const activeRes = await request(app)
        .get(`/api/citations/${activeV2CitationId}`)
        .set("Cookie", aliceCookie);
      expect(activeRes.status).toBe(200);
      const activeCite = VerifiedCitationDetailSchema.parse(activeRes.body);
      expect(activeCite.isActiveVersion).toBe(true);
      expect(activeCite.versionNumber).toBe(2);
      expect(activeCite.pageNumber).toBe(3);

      // 2. Historical v1 citation preserves v1 (never silently points to v2!) and warns clearly
      const histRes = await request(app)
        .get(`/api/citations/${historicalV1CitationId}`)
        .set("Cookie", aliceCookie);
      expect(histRes.status).toBe(200);
      const histCite = VerifiedCitationDetailSchema.parse(histRes.body);
      expect(histCite.versionId).toBe(v1Id);
      expect(histCite.versionNumber).toBe(1);
      expect(histCite.isActiveVersion).toBe(false);
      expect(histCite.versionStatusNote).toContain("superseded by active version v2");

      // 3. Message citations endpoint lists all verified citations for Alice, rejects Bob (404)
      const msgRes = await request(app)
        .get(`/api/messages/${messageId}/citations`)
        .set("Cookie", aliceCookie);
      expect(msgRes.status).toBe(200);
      expect(MessageCitationsResponseSchema.parse(msgRes.body).citations).toHaveLength(2);

      expect(
        (await request(app).get(`/api/citations/${activeV2CitationId}`).set("Cookie", bobCookie))
          .status
      ).toBe(404);
      expect(
        (await request(app).get(`/api/messages/${messageId}/citations`).set("Cookie", bobCookie))
          .status
      ).toBe(404);
    });

    it("rejects fabricated, mismatched, inactive, cross-user, and deleted citations via POST /api/citations/verify", async () => {
      // Valid active chunk succeeds
      const validRes = await request(app)
        .post("/api/citations/verify")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", aliceCookie)
        .send({ chunkId: v2ChunkId, documentId: docId, versionId: v2Id });
      expect(validRes.status).toBe(200);
      expect(VerifyCitationResponseSchema.parse(validRes.body).valid).toBe(true);

      // Non-existent fabricated chunk fails
      const fakeRes = await request(app)
        .post("/api/citations/verify")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", aliceCookie)
        .send({ chunkId: crypto.randomUUID() });
      expect(VerifyCitationResponseSchema.parse(fakeRes.body).valid).toBe(false);

      // Inactive v1 chunk rejected when requireActiveVersion=true
      const inactiveRes = await request(app)
        .post("/api/citations/verify")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", aliceCookie)
        .send({ chunkId: v1ChunkId, requireActiveVersion: true });
      expect(VerifyCitationResponseSchema.parse(inactiveRes.body).valid).toBe(false);

      // Deleted document chunk rejected
      const deletedRes = await request(app)
        .post("/api/citations/verify")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", aliceCookie)
        .send({ chunkId: deletedChunkId });
      expect(VerifyCitationResponseSchema.parse(deletedRes.body).valid).toBe(false);

      // Bob attempting to verify Alice's chunk fails closed
      const bobRes = await request(app)
        .post("/api/citations/verify")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", bobCookie)
        .send({ chunkId: v2ChunkId });
      expect(VerifyCitationResponseSchema.parse(bobRes.body).valid).toBe(false);
    });

    it("streams versioned PDF safely with sandbox CSP, blocks raw HTML /content streaming, and blocks deleted documents", async () => {
      // Versioned PDF preview & content for v1
      const v1PreviewRes = await request(app)
        .get(`/api/documents/${docId}/preview?versionId=${v1Id}`)
        .set("Cookie", aliceCookie);
      expect(v1PreviewRes.status).toBe(200);
      const v1Preview = DocumentPreviewResponseSchema.parse(v1PreviewRes.body);
      expect(v1Preview.versionNumber).toBe(1);
      expect(v1Preview.isActiveVersion).toBe(false);

      const v1ContentRes = await request(app)
        .get(`/api/documents/${docId}/content?versionId=${v1Id}`)
        .set("Cookie", aliceCookie);
      expect(v1ContentRes.status).toBe(200);
      expect(v1ContentRes.headers["x-content-type-options"]).toBe("nosniff");
      expect(v1ContentRes.headers["content-security-policy"]).toContain("sandbox");
      const payloadText = Buffer.isBuffer(v1ContentRes.body)
        ? v1ContentRes.body.toString("utf8")
        : String(v1ContentRes.text ?? "");
      expect(payloadText).toContain("v1 binary payload");

      // HTML inline streaming blocked (415) to prevent stored XSS, while /preview returns safe units
      const htmlContentRes = await request(app)
        .get(`/api/documents/${htmlDocId}/content`)
        .set("Cookie", aliceCookie);
      expect(htmlContentRes.status).toBe(415);

      const htmlPreviewRes = await request(app)
        .get(`/api/documents/${htmlDocId}/preview`)
        .set("Cookie", aliceCookie);
      expect(htmlPreviewRes.status).toBe(200);
      expect(DocumentPreviewResponseSchema.parse(htmlPreviewRes.body).hasBinaryStream).toBe(false);

      // Deleted documents & cross-user preview/content blocked with 404
      expect(
        (
          await request(app)
            .get(`/api/documents/${deletedDocId}/preview`)
            .set("Cookie", aliceCookie)
        ).status
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(`/api/documents/${deletedDocId}/content`)
            .set("Cookie", aliceCookie)
        ).status
      ).toBe(404);
      expect(
        (await request(app).get(`/api/documents/${docId}/content`).set("Cookie", bobCookie)).status
      ).toBe(404);
    });
  }
);
