import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { AuthResponseSchema } from "@virallens/shared";
import { createLogger } from "../../lib/logger.js";
import { createCsrfOriginMiddleware } from "../../middleware/csrf.js";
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
      upsertClerkUser(profile: ClerkUserProfile) {
        const existing = users.get(profile.id);
        const record = {
          id: profile.id,
          email: profile.email.toLowerCase(),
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

    const authService = new AuthService(store.repo, deletionService, {
      clerkPublishableKey: TEST_PK,
      clerkSecretKey: TEST_SK,
      clerkJwtKey: keyPair.publicKeyPem,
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
    app.use(express.json());
    app.use(createCsrfOriginMiddleware("http://localhost:3000"));

    const requireAuth = createRequireAuthMiddleware({
      clerkSecretKey: TEST_SK,
      clerkJwtKey: keyPair.publicKeyPem,
      authorizedParties: ["http://localhost:3000"],
      authService,
    });
    app.use("/api/auth", createAuthRouter({ authService, requireAuth }));
    app.use(createErrorHandler(logger));
    return { app, store };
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
});
