import path from "node:path";
import JSZip from "jszip";
import {
  DocumentDetailResponseSchema,
  DocumentListResponseSchema,
  DocumentStatusResponseSchema,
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
import {
  createClerkTestKeyPair,
  createStaticProfileResolver,
  signClerkTestJwt,
} from "../../test/clerk-test-helpers.js";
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
const TEST_PK = "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k";
const TEST_SK = "sk_test_example_secret_key";

function buildDbUrl(baseUrl: string, databaseName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

async function makeMinimalDocx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
  );
  zip.file(
    "word/document.xml",
    `<w:document><w:body><w:p><w:r><w:t>ViralLens DOCX</w:t></w:r></w:p></w:body></w:document>`
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

describe.skipIf(!RUN_DB_TESTS)(
  "Multi-format document uploads, private S3 storage, and isolation",
  () => {
    const testDbName = `virallens_docs_test_${Date.now()}`;
    const migrationsDir = path.resolve(import.meta.dirname, "../../../migrations");
    const logger = createLogger("silent");
    const uploadedKeys: string[] = [];

    let adminPool: Pool;
    let testPool: Pool;
    let storage: S3StorageProvider;
    let app: Express;
    let userACookie: string;
    let userBCookie: string;

    beforeAll(async () => {
      adminPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, "postgres"), 2);
      await adminPool.query(`CREATE DATABASE ${testDbName}`);
      testPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, testDbName), 6);
      await runMigrations(testPool, migrationsDir);

      storage = new S3StorageProvider({
        endpoint: STORAGE_ENDPOINT,
        region: process.env.STORAGE_REGION ?? "us-east-1",
        bucket: STORAGE_BUCKET,
        accessKeyId: STORAGE_ACCESS_KEY,
        secretAccessKey: STORAGE_SECRET_KEY,
        forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== "false",
      });
      await storage.ensureBucketExists();

      const keyPair = createClerkTestKeyPair();
      const userAId = "user_2docsAlice01";
      const userBId = "user_2docsBob01";

      app = createApp({
        corsOrigin: ALLOWED_ORIGIN,
        logger,
        checkReadiness: () => checkDatabaseHealth(testPool),
        pool: testPool,
        auth: {
          clerkPublishableKey: TEST_PK,
          clerkSecretKey: TEST_SK,
          clerkJwtKey: keyPair.publicKeyPem,
          resolveClerkProfile: createStaticProfileResolver({
            [userAId]: {
              id: userAId,
              email: "usera-docs@example.com",
              emailVerified: true,
              name: "User A",
            },
            [userBId]: {
              id: userBId,
              email: "userb-docs@example.com",
              emailVerified: true,
              name: "User B",
            },
          }),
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

      userACookie = `__session=${signClerkTestJwt(keyPair, { userId: userAId })}`;
      userBCookie = `__session=${signClerkTestJwt(keyPair, { userId: userBId })}`;
      await request(app).get("/api/auth/me").set("Cookie", userACookie).expect(200);
      await request(app).get("/api/auth/me").set("Cookie", userBCookie).expect(200);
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

    it("rejects unauthenticated access to all document endpoints", async () => {
      expect((await request(app).get("/api/documents")).status).toBe(401);
      expect(
        (
          await request(app)
            .post("/api/documents/upload")
            .set("Origin", ALLOWED_ORIGIN)
            .attach("file", Buffer.from("hello"), "hello.txt")
        ).status
      ).toBe(401);
    });

    it("uploads multi-format files to private MinIO storage, persists metadata, and enforces user isolation", async () => {
      const pdfContent = Buffer.from(
        "%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 1 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
      );
      const pdfRes = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach("file", pdfContent, {
          filename: "annual-report.pdf",
          contentType: "application/pdf",
        });

      expect(pdfRes.status).toBe(201);
      const pdfParsed = UploadDocumentResponseSchema.parse(pdfRes.body);
      expect(pdfParsed.document.latestVersion.detectedFormat).toBe("pdf");
      expect(pdfParsed.document.latestVersion.formatCategory).toBe("document");
      expect(pdfParsed.document.latestVersion.processingStage).toBe("uploaded");
      expect(pdfParsed.document.latestVersion.extractionStatus).toBe("pending");
      expect(pdfParsed.job.status).toBe("pending");

      const docId = pdfParsed.document.id;
      const keyRow = await testPool.query<{ storage_key: string }>(
        `SELECT storage_key FROM document_versions WHERE id = $1`,
        [pdfParsed.document.latestVersion.id]
      );
      const storageKey = keyRow.rows[0]!.storage_key;
      uploadedKeys.push(storageKey);

      // Confirm object exists in private MinIO bucket and is NOT publicly readable
      const head = await storage.headObject(storageKey);
      expect(head).not.toBeNull();
      expect(head?.contentLength).toBe(pdfContent.length);

      const directPublicAttempt = await fetch(
        `${STORAGE_ENDPOINT}/${STORAGE_BUCKET}/${storageKey}`
      );
      expect(directPublicAttempt.status).toBe(403);

      // Upload DOCX, CSV, JSON, PNG, and TS files
      const samples: Array<{
        name: string;
        mime: string;
        buf: Buffer;
        format: string;
        cat: string;
      }> = [
        {
          name: "spec.docx",
          mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          buf: await makeMinimalDocx(),
          format: "docx",
          cat: "document",
        },
        {
          name: "sales.csv",
          mime: "text/csv",
          buf: Buffer.from("region,amount\nUS,5000\n"),
          format: "csv",
          cat: "spreadsheet",
        },
        {
          name: "data.json",
          mime: "application/json",
          buf: Buffer.from('{"ok":true}'),
          format: "json",
          cat: "web_data",
        },
        {
          name: "scan.png",
          mime: "image/png",
          buf: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
          format: "png",
          cat: "image",
        },
        {
          name: "index.ts",
          mime: "text/typescript",
          buf: Buffer.from("export const hello = 'world';\n"),
          format: "ts",
          cat: "code",
        },
      ];

      for (const s of samples) {
        const up = await request(app)
          .post("/api/documents/upload")
          .set("Origin", ALLOWED_ORIGIN)
          .set("Cookie", userACookie)
          .attach("file", s.buf, { filename: s.name, contentType: s.mime });
        expect(up.status).toBe(201);
        const parsed = UploadDocumentResponseSchema.parse(up.body);
        expect(parsed.document.latestVersion.detectedFormat).toBe(s.format);
        expect(parsed.document.latestVersion.formatCategory).toBe(s.cat);

        const kr = await testPool.query<{ storage_key: string }>(
          `SELECT storage_key FROM document_versions WHERE id = $1`,
          [parsed.document.latestVersion.id]
        );
        uploadedKeys.push(kr.rows[0]!.storage_key);
      }

      // List & filter for User A
      const listAll = await request(app).get("/api/documents").set("Cookie", userACookie);
      expect(listAll.status).toBe(200);
      expect(DocumentListResponseSchema.parse(listAll.body).total).toBe(6);

      const listCode = await request(app)
        .get("/api/documents?category=code")
        .set("Cookie", userACookie);
      expect(listCode.status).toBe(200);
      expect(DocumentListResponseSchema.parse(listCode.body).documents).toHaveLength(1);

      // Detail, status, and authenticated download for User A
      const detail = await request(app).get(`/api/documents/${docId}`).set("Cookie", userACookie);
      expect(detail.status).toBe(200);
      expect(DocumentDetailResponseSchema.parse(detail.body).versions).toHaveLength(1);

      const status = await request(app)
        .get(`/api/documents/${docId}/status`)
        .set("Cookie", userACookie);
      expect(status.status).toBe(200);
      expect(DocumentStatusResponseSchema.parse(status.body).detectedFormat).toBe("pdf");

      const download = await request(app)
        .get(`/api/documents/${docId}/download`)
        .set("Cookie", userACookie);
      expect(download.status).toBe(200);
      expect(download.headers["content-disposition"]).toContain("attachment;");
      expect(download.headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.compare(download.body as Buffer, pdfContent)).toBe(0);

      // Signed URL download works when fetched
      const signedRes = await request(app)
        .get(`/api/documents/${docId}/download?mode=url`)
        .set("Cookie", userACookie);
      expect(signedRes.status).toBe(200);
      const signedBody = signedRes.body as { url: string; expiresInSeconds: number };
      const signedFetch = await fetch(signedBody.url);
      expect(signedFetch.status).toBe(200);

      // Cross-user isolation: User B cannot list, inspect, check status, or download User A's files
      const listB = await request(app).get("/api/documents").set("Cookie", userBCookie);
      expect(listB.status).toBe(200);
      expect(DocumentListResponseSchema.parse(listB.body).total).toBe(0);

      expect(
        (await request(app).get(`/api/documents/${docId}`).set("Cookie", userBCookie)).status
      ).toBe(404);
      expect(
        (await request(app).get(`/api/documents/${docId}/status`).set("Cookie", userBCookie)).status
      ).toBe(404);
      expect(
        (await request(app).get(`/api/documents/${docId}/download`).set("Cookie", userBCookie))
          .status
      ).toBe(404);
    });

    it("rejects disguised executables, bad JSON, and oversized uploads without creating DB rows", async () => {
      const beforeCount = (
        await testPool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM documents`)
      ).rows[0]!.c;

      const fakePdf = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach("file", Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x00]), {
          filename: "malware.pdf",
          contentType: "application/pdf",
        });
      expect(fakePdf.status).toBe(400);

      const badJson = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach("file", Buffer.from("{bad"), {
          filename: "broken.json",
          contentType: "application/json",
        });
      expect(badJson.status).toBe(400);

      const oversized = await request(app)
        .post("/api/documents/upload")
        .set("Origin", ALLOWED_ORIGIN)
        .set("Cookie", userACookie)
        .attach("file", Buffer.alloc(6 * 1024 * 1024, 0x41), {
          filename: "huge.txt",
          contentType: "text/plain",
        });
      expect(oversized.status).toBe(413);

      const afterCount = (
        await testPool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM documents`)
      ).rows[0]!.c;
      expect(afterCount).toBe(beforeCount);
    });
  }
);
