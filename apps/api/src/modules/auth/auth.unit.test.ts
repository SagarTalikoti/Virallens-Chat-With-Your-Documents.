import crypto from "node:crypto";
import { createClerkClient } from "@clerk/express";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { AuthResponseSchema } from "@virallens/shared";
import { createLogger } from "../../lib/logger.js";
import { createCsrfOriginMiddleware, parseAllowedOrigins } from "../../middleware/csrf.js";
import { createErrorHandler } from "../../middleware/error-handler.js";
import { createRequireAuthMiddleware } from "../../middleware/require-auth.js";
import {
  createClerkTestKeyPair,
  signClerkTestJwt,
  signClerkWebhookPayload,
} from "../../test/clerk-test-helpers.js";
import type { AuthRepository, ClerkUserProfile } from "./auth.repo.js";
import { createAuthRouter } from "./auth.routes.js";
import { AuthService } from "./auth.service.js";
import { createClerkWebhookRouter } from "./webhook.routes.js";
import type { DeletionService } from "../deletion/deletion.service.js";

const TEST_PK = "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k";
const TEST_SK = "sk_test_example_secret_key";
const WEBHOOK_SECRET = `whsec_${crypto.randomBytes(24).toString("base64")}`;

function createInMemoryAuthRepo() {
  const users = new Map<
    string,
    { id: string; email: string; name: string; imageUrl: string | null; createdAt: string }
  >();

  return {
    users,
    repo: {
      findUserById(id: string) {
        const u = users.get(id);
        return Promise.resolve(
          u
            ? {
                id: u.id,
                email: u.email,
                name: u.name,
                imageUrl: u.imageUrl,
                authProvider: "clerk" as const,
                createdAt: u.createdAt,
              }
            : null
        );
      },
      findUserByEmail(email: string) {
        const normalized = email.trim().toLowerCase();
        for (const u of users.values()) {
          if (u.email === normalized) {
            return Promise.resolve({
              id: u.id,
              email: u.email,
              name: u.name,
              imageUrl: u.imageUrl,
              authProvider: "clerk" as const,
              createdAt: u.createdAt,
            });
          }
        }
        return Promise.resolve(null);
      },
      upsertClerkUser(profile: ClerkUserProfile) {
        const normalized = profile.email.toLowerCase();
        for (const u of users.values()) {
          if (u.email === normalized && u.id !== profile.id) {
            return Promise.reject(
              Object.assign(new Error("Email already exists"), {
                statusCode: 409,
                code: "EMAIL_ALREADY_EXISTS",
                isOperational: true,
              })
            );
          }
        }
        const existing = users.get(profile.id);
        const record = {
          id: profile.id,
          email: normalized,
          name: profile.name,
          imageUrl: profile.imageUrl ?? null,
          authProvider: "clerk" as const,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
        };
        users.set(profile.id, record);
        return Promise.resolve(record);
      },
    } as unknown as AuthRepository,
  };
}

describe("Clerk Express JWT verification, CSRF & webhook security (unit)", () => {
  const keyPair = createClerkTestKeyPair();
  const logger = createLogger("silent");

  function buildTestApp() {
    const store = createInMemoryAuthRepo();
    const deletionService = {
      deleteAccountAndData: vi.fn((userId: string) => {
        store.users.delete(userId);
        return Promise.resolve({
          deletedDocumentCount: 0,
          deletionJobId: null,
          storageKeysCount: 0,
        });
      }),
    } as unknown as DeletionService;

    const deleteClerkUserSpy = vi.fn(() => Promise.resolve({ id: "deleted" }));
    const fakeClerkClient = createClerkClient({
      publishableKey: TEST_PK,
      secretKey: TEST_SK,
    });
    fakeClerkClient.users.deleteUser =
      deleteClerkUserSpy as unknown as typeof fakeClerkClient.users.deleteUser;

    const authService = new AuthService(store.repo, deletionService, {
      clerkPublishableKey: TEST_PK,
      clerkSecretKey: TEST_SK,
      clerkJwtKey: keyPair.publicKeyPem,
      clerkClient: fakeClerkClient,
      resolveClerkProfile: (userId) =>
        Promise.resolve({
          id: userId,
          email: `${userId.toLowerCase()}@example.com`,
          emailVerified: true,
          name: "Ada Lovelace",
          imageUrl: null,
        }),
    });

    const app = express();
    app.use(
      "/api/webhooks",
      express.raw({ type: "application/json", limit: "1mb" }),
      createClerkWebhookRouter({
        webhookSecret: WEBHOOK_SECRET,
        authService,
        logger,
      })
    );
    app.use(cookieParser());
    app.use(express.json());
    const allowedOrigins = "http://localhost:3000,https://virallense.vercel.app";
    app.use(createCsrfOriginMiddleware(allowedOrigins));

    const requireAuth = createRequireAuthMiddleware({
      clerkSecretKey: TEST_SK,
      clerkJwtKey: keyPair.publicKeyPem,
      authorizedParties: parseAllowedOrigins(allowedOrigins),
      authService,
    });
    app.use("/api/auth", createAuthRouter({ authService, requireAuth }));
    app.use(createErrorHandler(logger));
    return { app, store, deleteClerkUserSpy };
  }

  it("verifies valid Clerk Bearer JWT and derives userId strictly from verified session", async () => {
    const { app } = buildTestApp();
    const token = signClerkTestJwt(keyPair, {
      userId: "user_2clerkAlice001",
      authorizedParty: "http://localhost:3000",
    });

    const res = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .set("X-User-Id", "user_2spoofedBob999");

    expect(res.status).toBe(200);
    const parsed = AuthResponseSchema.parse(res.body);
    expect(parsed.user.id).toBe("user_2clerkAlice001");
    expect(parsed.user.email).toBe("user_2clerkalice001@example.com");
  });

  it("rejects missing, wrong-key, expired, and unauthorized-party JWTs", async () => {
    const { app } = buildTestApp();
    expect((await request(app).get("/api/auth/me")).status).toBe(401);

    const wrongKeyPair = createClerkTestKeyPair();
    const wrongSig = signClerkTestJwt(wrongKeyPair, { userId: "user_2wrongSig" });
    expect(
      (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${wrongSig}`)).status
    ).toBe(401);

    const expired = signClerkTestJwt(keyPair, {
      userId: "user_2expired",
      expiresInSeconds: -120,
    });
    expect(
      (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${expired}`)).status
    ).toBe(401);

    const badAzp = signClerkTestJwt(keyPair, {
      userId: "user_2badAzp",
      authorizedParty: "https://evil.example.com",
    });
    expect(
      (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${badAzp}`)).status
    ).toBe(401);
  });

  it("verifies Clerk Svix webhook signatures and rejects tampered payloads", async () => {
    const { app, store } = buildTestApp();
    const createPayload = {
      type: "user.created",
      data: {
        id: "user_2webhookUser01",
        first_name: "Ada",
        last_name: "Lovelace",
        image_url: "https://img.clerk.com/ada.png",
        primary_email_address_id: "email_1",
        email_addresses: [
          { id: "email_1", email_address: "ada@example.com", verification: { status: "verified" } },
        ],
      },
    };
    const signed = signClerkWebhookPayload(createPayload, WEBHOOK_SECRET);

    const tamperedRes = await request(app)
      .post("/api/webhooks/clerk")
      .set("Content-Type", "application/json")
      .set(signed.headers)
      .send(signed.rawBody.replace("ada@example.com", "attacker@example.com"));
    expect(tamperedRes.status).toBe(401);

    const validRes = await request(app)
      .post("/api/webhooks/clerk")
      .set("Content-Type", "application/json")
      .set(signed.headers)
      .send(signed.rawBody);
    expect(validRes.status).toBe(200);
    expect(store.users.get("user_2webhookUser01")?.email).toBe("ada@example.com");

    const delSigned = signClerkWebhookPayload(
      { type: "user.deleted", data: { id: "user_2webhookUser01" } },
      WEBHOOK_SECRET
    );
    const delRes = await request(app)
      .post("/api/webhooks/clerk")
      .set("Content-Type", "application/json")
      .set(delSigned.headers)
      .send(delSigned.rawBody);
    expect(delRes.status).toBe(200);
    expect(store.users.has("user_2webhookUser01")).toBe(false);
  });

  it("enforces CSRF origin validation on cookie mutations and isolates account deletion", async () => {
    const { app, store, deleteClerkUserSpy } = buildTestApp();
    const token = signClerkTestJwt(keyPair, {
      userId: "user_2csrfAlice01",
      authorizedParty: "https://virallense.vercel.app",
    });

    // Reject cross-origin state-changing request
    const crossOrigin = await request(app)
      .delete("/api/auth/account")
      .set("Origin", "https://evil.example.com")
      .set("Authorization", `Bearer ${token}`);
    expect(crossOrigin.status).toBe(403);
    expect((crossOrigin.body as { error: { code: string } }).error.code).toBe(
      "CSRF_ORIGIN_MISMATCH"
    );

    // Reject __session cookie mutation missing Origin/Referer and X-Requested-With
    const cookieNoCsrf = await request(app)
      .delete("/api/auth/account")
      .set("Cookie", `__session=${token}`);
    expect(cookieNoCsrf.status).toBe(403);
    expect((cookieNoCsrf.body as { error: { code: string } }).error.code).toBe(
      "CSRF_PROTECTION_REQUIRED"
    );

    // Unauthenticated DELETE rejected with 401
    expect((await request(app).delete("/api/auth/account")).status).toBe(401);

    // Seed Bob and Alice, ensure DELETE /api/auth/account only deletes verified Alice
    await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
    await store.repo.upsertClerkUser({
      id: "user_2bobKeep01",
      email: "bob@example.com",
      emailVerified: true,
      name: "Bob Keep",
    });

    const okDelete = await request(app)
      .delete("/api/auth/account")
      .set("Origin", "https://virallense.vercel.app")
      .set("Authorization", `Bearer ${token}`)
      .send({ userId: "user_2bobKeep01" });
    expect(okDelete.status).toBe(200);
    expect(deleteClerkUserSpy).toHaveBeenCalledWith("user_2csrfAlice01");
    expect(deleteClerkUserSpy).not.toHaveBeenCalledWith("user_2bobKeep01");
    expect(store.users.has("user_2csrfAlice01")).toBe(false);
    expect(store.users.has("user_2bobKeep01")).toBe(true);
  });

  it("purges orphaned deleted Clerk account and allows verified re-signup with same email", async () => {
    const store = createInMemoryAuthRepo();
    const deletionService = {
      deleteAccountAndData: vi.fn((userId: string) => {
        store.users.delete(userId);
        return Promise.resolve({
          deletedDocumentCount: 1,
          deletionJobId: null,
          storageKeysCount: 0,
        });
      }),
    } as unknown as DeletionService;

    await store.repo.upsertClerkUser({
      id: "user_oldDeleted01",
      email: "repeat@example.com",
      emailVerified: true,
      name: "Old User",
    });

    const authService = new AuthService(store.repo, deletionService, {
      clerkPublishableKey: TEST_PK,
      clerkSecretKey: TEST_SK,
      clerkJwtKey: keyPair.publicKeyPem,
      resolveClerkProfile: (userId) => {
        if (userId === "user_oldDeleted01") {
          return Promise.resolve(null);
        }
        return Promise.resolve({
          id: userId,
          email: "repeat@example.com",
          emailVerified: true,
          name: "New User",
        });
      },
    });

    const recreated = await authService.authenticateClerkUser("user_newSignedUp02");
    expect(recreated.id).toBe("user_newSignedUp02");
    expect(recreated.email).toBe("repeat@example.com");
    expect(store.users.has("user_oldDeleted01")).toBe(false);
    expect(store.users.has("user_newSignedUp02")).toBe(true);
  });
});
