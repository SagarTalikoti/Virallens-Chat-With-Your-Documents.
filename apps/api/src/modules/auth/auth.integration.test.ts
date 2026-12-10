import crypto from "node:crypto";
import path from "node:path";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AuthResponseSchema, DeleteAccountResponseSchema } from "@virallens/shared";
import { createApp } from "../../app.js";
import { createClerkClient } from "@clerk/express";
import { runMigrations } from "../../db/migrator.js";
import { checkDatabaseHealth, createDatabasePool } from "../../lib/db.js";
import { createLogger } from "../../lib/logger.js";
import {
  createClerkTestKeyPair,
  createStaticProfileResolver,
  signClerkTestJwt,
  signClerkWebhookPayload,
} from "../../test/clerk-test-helpers.js";
import type {
  PutObjectInput,
  StorageProvider,
  StoredObjectStream,
} from "../storage/storage.types.js";
import { Readable } from "node:stream";

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === "1";
const TEST_PK = "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k";
const TEST_SK = "sk_test_example_secret_key";
const WEBHOOK_SECRET = `whsec_${crypto.randomBytes(24).toString("base64")}`;

function createInMemoryStorage(): StorageProvider & { objects: Map<string, Buffer> } {
  const objects = new Map<string, Buffer>();
  return {
    providerName: "s3",
    objects,
    ensureBucketExists: () => Promise.resolve(),
    putObject: (input: PutObjectInput) => {
      const buf = Buffer.isBuffer(input.body) ? input.body : Buffer.alloc(0);
      objects.set(input.key, Buffer.from(buf));
      return Promise.resolve();
    },
    getObjectStream: (key: string): Promise<StoredObjectStream> => {
      const buf = objects.get(key);
      if (!buf) {
        return Promise.reject(new Error(`Missing object ${key}`));
      }
      return Promise.resolve({
        stream: Readable.from(buf),
        contentType: "application/pdf",
        contentLength: buf.length,
      });
    },
    deleteObject: (key: string) => {
      objects.delete(key);
      return Promise.resolve();
    },
    getSignedDownloadUrl: (key: string) => Promise.resolve(`http://private-s3.local/${key}`),
    headObject: (key: string) => {
      const buf = objects.get(key);
      return Promise.resolve(
        buf ? { contentLength: buf.length, contentType: "application/pdf" } : null
      );
    },
  };
}

function getBaseAdminUrl(): string {
  const configured =
    process.env.DATABASE_URL ??
    "postgresql://virallens:virallens_dev_password@localhost:5433/virallens";
  const url = new URL(configured);
  url.pathname = "/postgres";
  return url.toString();
}

describe.skipIf(!RUN_DB_TESTS)(
  "Clerk authentication, legacy migration, and account cleanup",
  () => {
    const testDbName = `virallens_clerk_auth_${Date.now()}`;
    const keyPair = createClerkTestKeyPair();
    const logger = createLogger("silent");
    const storage = createInMemoryStorage();
    const deleteClerkUserSpy = vi.fn(() => Promise.resolve({ id: "deleted" }));

    let adminPool: Pool;
    let testPool: Pool;
    let app: Express;

    beforeAll(async () => {
      adminPool = createDatabasePool(getBaseAdminUrl(), 2, logger);
      await adminPool.query(`CREATE DATABASE "${testDbName}"`);

      const dbUrl = new URL(getBaseAdminUrl());
      dbUrl.pathname = `/${testDbName}`;
      testPool = createDatabasePool(dbUrl.toString(), 5, logger);

      const migrationsDir = path.resolve(import.meta.dirname, "../../../migrations");
      await runMigrations(testPool, migrationsDir);

      const fakeClerkClient = createClerkClient({
        publishableKey: TEST_PK,
        secretKey: TEST_SK,
      });
      fakeClerkClient.users.deleteUser =
        deleteClerkUserSpy as unknown as typeof fakeClerkClient.users.deleteUser;

      app = createApp({
        corsOrigin: "http://localhost:3000",
        logger,
        checkReadiness: () => checkDatabaseHealth(testPool),
        pool: testPool,
        auth: {
          clerkPublishableKey: TEST_PK,
          clerkSecretKey: TEST_SK,
          clerkJwtKey: keyPair.publicKeyPem,
          clerkWebhookSecret: WEBHOOK_SECRET,
          clerkClient: fakeClerkClient,
          resolveClerkProfile: createStaticProfileResolver({
            user_2aliceClerk01: {
              id: "user_2aliceClerk01",
              email: "alice@example.com",
              emailVerified: true,
              name: "Alice Smith",
            },
            user_2bobClerk01: {
              id: "user_2bobClerk01",
              email: "bob@example.com",
              emailVerified: true,
              name: "Bob Jones",
            },
            user_2migratedLegacy01: {
              id: "user_2migratedLegacy01",
              email: "legacy@example.com",
              emailVerified: true,
              name: "Migrated Legacy",
            },
            user_2unverifiedAttack: {
              id: "user_2unverifiedAttack",
              email: "victim@example.com",
              emailVerified: false,
              name: "Attacker",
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
          signedUrlTtlSeconds: 60,
          uploadRateLimitMax: 100,
        },
      });
    }, 30_000);

    afterAll(async () => {
      if (testPool) await testPool.end();
      if (adminPool) {
        await adminPool.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [testDbName]
        );
        await adminPool.query(`DROP DATABASE IF EXISTS "${testDbName}"`);
        await adminPool.end();
      }
    });

    it("verifies Clerk JWTs on /api/auth/me and rejects unauthenticated or invalid tokens", async () => {
      expect((await request(app).get("/api/auth/me")).status).toBe(401);

      const expired = signClerkTestJwt(keyPair, {
        userId: "user_2aliceClerk01",
        expiresInSeconds: -60,
      });
      expect(
        (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${expired}`)).status
      ).toBe(401);

      const token = signClerkTestJwt(keyPair, {
        userId: "user_2aliceClerk01",
        authorizedParty: "http://localhost:3000",
      });
      const res = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${token}`)
        .set("X-User-Id", "user_2bobClerk01");

      expect(res.status).toBe(200);
      const parsed = AuthResponseSchema.parse(res.body);
      expect(parsed.user.id).toBe("user_2aliceClerk01");
      expect(parsed.user.email).toBe("alice@example.com");
    });

    it("migrates legacy UUID user relationships safely on verified-email Clerk sign-in without losing data", async () => {
      const legacyId = crypto.randomUUID();
      const docId = crypto.randomUUID();
      const versionId = crypto.randomUUID();

      await testPool.query(
        `INSERT INTO users (id, email, name, password_hash, auth_provider)
       VALUES ($1, 'legacy@example.com', 'Old Legacy', NULL, 'legacy')`,
        [legacyId]
      );
      await testPool.query(
        `INSERT INTO documents (id, user_id, title, original_filename)
       VALUES ($1, $2, 'Legacy Doc', 'legacy.pdf')`,
        [docId, legacyId]
      );
      await testPool.query(
        `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, file_size_bytes, sha256, processing_stage, is_active)
       VALUES ($1, $2, $3, 1, $4, 'application/pdf', 100, $5, 'ready', true)`,
        [versionId, docId, legacyId, `users/${legacyId}/legacy.pdf`, "a".repeat(64)]
      );
      await testPool.query(`UPDATE documents SET active_version_id = $1 WHERE id = $2`, [
        versionId,
        docId,
      ]);

      const token = signClerkTestJwt(keyPair, { userId: "user_2migratedLegacy01" });
      const meRes = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
      expect(meRes.status).toBe(200);
      expect((meRes.body as { user: { id: string } }).user.id).toBe("user_2migratedLegacy01");

      const docsRes = await request(app)
        .get("/api/documents")
        .set("Authorization", `Bearer ${token}`);
      expect(docsRes.status).toBe(200);
      expect((docsRes.body as { documents: Array<{ id: string }> }).documents).toHaveLength(1);
    });

    it("refuses to link legacy user data when Clerk email is unverified", async () => {
      const victimId = crypto.randomUUID();
      await testPool.query(
        `INSERT INTO users (id, email, name, password_hash, auth_provider)
       VALUES ($1, 'victim@example.com', 'Victim User', NULL, 'legacy')`,
        [victimId]
      );

      const token = signClerkTestJwt(keyPair, { userId: "user_2unverifiedAttack" });
      const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(403);
    });

    it("enforces cross-user isolation and supports account self-deletion & Clerk webhook cleanup", async () => {
      const aliceToken = signClerkTestJwt(keyPair, { userId: "user_2aliceClerk01" });
      const bobToken = signClerkTestJwt(keyPair, { userId: "user_2bobClerk01" });

      expect(
        (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${bobToken}`)).status
      ).toBe(200);

      const docId = crypto.randomUUID();
      const verId = crypto.randomUUID();
      const aliceKey = `users/user_2aliceClerk01/documents/${docId}/${verId}.pdf`;
      await storage.putObject({
        key: aliceKey,
        body: Buffer.from("pdf"),
        contentType: "application/pdf",
        contentLength: 3,
      });
      await testPool.query(
        `INSERT INTO documents (id, user_id, title, original_filename) VALUES ($1, 'user_2aliceClerk01', 'Alice Secret', 'secret.pdf')`,
        [docId]
      );
      await testPool.query(
        `INSERT INTO document_versions (id, document_id, user_id, version_number, storage_key, mime_type, file_size_bytes, sha256, processing_stage, is_active)
       VALUES ($1, $2, 'user_2aliceClerk01', 1, $3, 'application/pdf', 3, $4, 'ready', true)`,
        [verId, docId, aliceKey, "b".repeat(64)]
      );

      // Bob cannot view Alice's document
      expect(
        (
          await request(app)
            .get(`/api/documents/${docId}`)
            .set("Authorization", `Bearer ${bobToken}`)
        ).status
      ).toBe(404);

      // Alice deletes her own account via DELETE /api/auth/account
      const delRes = await request(app)
        .delete("/api/auth/account")
        .set("Origin", "http://localhost:3000")
        .set("Authorization", `Bearer ${aliceToken}`);
      expect(delRes.status).toBe(200);
      const parsedDel = DeleteAccountResponseSchema.parse(delRes.body);
      expect(parsedDel.deletedDocumentCount).toBe(1);
      expect(parsedDel.storageCleanupQueued).toBe(true);
      expect(deleteClerkUserSpy).toHaveBeenCalledWith("user_2aliceClerk01");

      expect(
        (await testPool.query(`SELECT id FROM users WHERE id = 'user_2aliceClerk01'`)).rows
      ).toHaveLength(0);
      expect(
        (await testPool.query(`SELECT id FROM documents WHERE user_id = 'user_2aliceClerk01'`)).rows
      ).toHaveLength(0);

      // Bob account deleted via Clerk webhook `user.deleted`
      const webhookSigned = signClerkWebhookPayload(
        { type: "user.deleted", data: { id: "user_2bobClerk01" } },
        WEBHOOK_SECRET
      );
      const webhookRes = await request(app)
        .post("/api/webhooks/clerk")
        .set("Content-Type", "application/json")
        .set(webhookSigned.headers)
        .send(webhookSigned.rawBody);
      expect(webhookRes.status).toBe(200);
      expect(
        (await testPool.query(`SELECT id FROM users WHERE id = 'user_2bobClerk01'`)).rows
      ).toHaveLength(0);
    });
  }
);
