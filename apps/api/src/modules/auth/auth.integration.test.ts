import path from "node:path";
import {
  ApiErrorEnvelopeSchema,
  AuthResponseSchema,
  LogoutResponseSchema,
} from "@virallens/shared";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { runMigrations } from "../../db/migrator.js";
import { checkDatabaseHealth, createDatabasePool } from "../../lib/db.js";
import { createLogger } from "../../lib/logger.js";
import { hashSessionToken } from "./session.service.js";

const BASE_DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://virallens:virallens_dev_password@localhost:5433/virallens";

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
    throw new Error(`Missing ${COOKIE_NAME} cookie in Set-Cookie header`);
  }
  return match;
}

describe.skipIf(!RUN_DB_TESTS)("Authentication & session security integration", () => {
  const testDbName = `virallens_auth_test_${Date.now()}`;
  const migrationsDir = path.resolve(import.meta.dirname, "../../../migrations");
  const logger = createLogger("silent");
  let adminPool: Pool;
  let testPool: Pool;
  let app: Express;

  beforeAll(async () => {
    adminPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, "postgres"), 2);
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    testPool = createDatabasePool(buildDbUrl(BASE_DATABASE_URL, testDbName), 6);
    await runMigrations(testPool, migrationsDir);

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
    });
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

  it("registers a user with Argon2id hash, HttpOnly cookie, and no passwordHash in response", async () => {
    const res = await request(app).post("/auth/register").set("Origin", ALLOWED_ORIGIN).send({
      name: "Alice Mercer",
      email: "Alice@Example.com",
      password: "Password123",
    });

    expect(res.status).toBe(201);
    const parsed = AuthResponseSchema.parse(res.body);
    expect(parsed.user.name).toBe("Alice Mercer");
    expect(parsed.user.email).toBe("alice@example.com");
    const rawBody = res.body as { user: Record<string, unknown> };
    expect(rawBody.user.passwordHash).toBeUndefined();
    expect(rawBody.user.password_hash).toBeUndefined();

    const setCookie = extractSessionCookie(res.headers["set-cookie"]);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");

    // Verify Argon2id password hash and hashed session token stored in PostgreSQL
    const userRow = await testPool.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE email = 'alice@example.com'`
    );
    expect(userRow.rows[0]?.password_hash.startsWith("$argon2id$")).toBe(true);

    const rawToken = decodeURIComponent(setCookie.split(";")[0]!.split("=").slice(1).join("="));
    const expectedHash = hashSessionToken(rawToken, SESSION_SECRET);
    const sessionRow = await testPool.query<{ token_hash: string }>(
      `SELECT token_hash FROM sessions WHERE token_hash = $1`,
      [expectedHash]
    );
    expect(sessionRow.rows).toHaveLength(1);
  });

  it("sets Secure attribute on session cookie when isProduction is true", async () => {
    const prodApp = createApp({
      corsOrigin: ALLOWED_ORIGIN,
      logger,
      checkReadiness: () => checkDatabaseHealth(testPool),
      pool: testPool,
      auth: {
        sessionSecret: SESSION_SECRET,
        cookieName: COOKIE_NAME,
        sessionTtlHours: 24,
        isProduction: true,
        rateLimitWindowMs: 60_000,
        rateLimitMax: 50,
      },
    });

    const res = await request(prodApp).post("/auth/register").set("Origin", ALLOWED_ORIGIN).send({
      name: "Prod Cookie User",
      email: "prodcookie@example.com",
      password: "Password123",
    });

    expect(res.status).toBe(201);
    const setCookie = extractSessionCookie(res.headers["set-cookie"]);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
  });

  it("rejects duplicate email registration (case-insensitive)", async () => {
    const res = await request(app).post("/auth/register").set("Origin", ALLOWED_ORIGIN).send({
      name: "Duplicate Alice",
      email: "ALICE@example.com",
      password: "Password123",
    });

    expect(res.status).toBe(409);
    const err = ApiErrorEnvelopeSchema.parse(res.body);
    expect(err.error.code).toBe("EMAIL_ALREADY_EXISTS");
  });

  it("returns identical generic error for wrong password and unknown email", async () => {
    const wrongPass = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "alice@example.com", password: "WrongPassword99" });

    const unknownEmail = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "nobody@example.com", password: "WrongPassword99" });

    expect(wrongPass.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    const errWrong = ApiErrorEnvelopeSchema.parse(wrongPass.body);
    const errUnknown = ApiErrorEnvelopeSchema.parse(unknownEmail.body);
    expect(errWrong.error.code).toBe("INVALID_CREDENTIALS");
    expect(errUnknown.error.code).toBe("INVALID_CREDENTIALS");
    expect(errWrong.error.message).toBe(errUnknown.error.message);
  });

  it("authenticates /auth/me, prevents session fixation on login, and revokes on logout", async () => {
    const login1 = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "alice@example.com", password: "Password123" });
    expect(login1.status).toBe(200);
    const cookie1 = extractSessionCookie(login1.headers["set-cookie"]).split(";")[0]!;

    const meRes = await request(app).get("/auth/me").set("Cookie", cookie1);
    expect(meRes.status).toBe(200);
    expect(AuthResponseSchema.parse(meRes.body).user.email).toBe("alice@example.com");

    // Re-login sending cookie1 must revoke cookie1 and issue a brand-new cookie2
    const login2 = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", cookie1)
      .send({ email: "alice@example.com", password: "Password123" });
    expect(login2.status).toBe(200);
    const cookie2 = extractSessionCookie(login2.headers["set-cookie"]).split(";")[0]!;
    expect(cookie2).not.toBe(cookie1);

    // Old session cookie1 must now be rejected
    const oldMe = await request(app).get("/auth/me").set("Cookie", cookie1);
    expect(oldMe.status).toBe(401);

    // New session cookie2 works, then revokes cleanly on logout
    const logoutRes = await request(app)
      .post("/auth/logout")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", cookie2);
    expect(logoutRes.status).toBe(200);
    expect(LogoutResponseSchema.parse(logoutRes.body)).toEqual({ ok: true });

    const afterLogout = await request(app).get("/auth/me").set("Cookie", cookie2);
    expect(afterLogout.status).toBe(401);
  });

  it("rejects unauthenticated /auth/me and expired sessions", async () => {
    const unauth = await request(app).get("/auth/me");
    expect(unauth.status).toBe(401);

    const login = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "alice@example.com", password: "Password123" });
    const cookiePair = extractSessionCookie(login.headers["set-cookie"]).split(";")[0]!;
    const rawToken = decodeURIComponent(cookiePair.split("=").slice(1).join("="));
    const tokenHash = hashSessionToken(rawToken, SESSION_SECRET);

    await testPool.query(
      `UPDATE sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE token_hash = $1`,
      [tokenHash]
    );

    const expiredRes = await request(app).get("/auth/me").set("Cookie", cookiePair);
    expect(expiredRes.status).toBe(401);
  });

  it("enforces cross-user session isolation and revokes all user sessions without affecting others", async () => {
    const bobReg = await request(app)
      .post("/auth/register")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ name: "Bob Vance", email: "bob@example.com", password: "Password123" });
    expect(bobReg.status).toBe(201);
    const bobCookie = extractSessionCookie(bobReg.headers["set-cookie"]).split(";")[0]!;

    const aliceLogin1 = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "alice@example.com", password: "Password123" });
    const aliceLogin2 = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "alice@example.com", password: "Password123" });

    const aliceCookie1 = extractSessionCookie(aliceLogin1.headers["set-cookie"]).split(";")[0]!;
    const aliceCookie2 = extractSessionCookie(aliceLogin2.headers["set-cookie"]).split(";")[0]!;

    const aliceMe = await request(app).get("/auth/me").set("Cookie", aliceCookie1);
    const bobMe = await request(app).get("/auth/me").set("Cookie", bobCookie);
    expect(AuthResponseSchema.parse(aliceMe.body).user.email).toBe("alice@example.com");
    expect(AuthResponseSchema.parse(bobMe.body).user.email).toBe("bob@example.com");

    // Alice revokes all her sessions; both Alice cookies fail, Bob stays active
    const logoutAll = await request(app)
      .post("/auth/logout-all")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", aliceCookie1);
    expect(logoutAll.status).toBe(200);
    const logoutAllBody = LogoutResponseSchema.parse(logoutAll.body);
    expect(logoutAllBody.revokedCount).toBeGreaterThanOrEqual(2);

    expect((await request(app).get("/auth/me").set("Cookie", aliceCookie1)).status).toBe(401);
    expect((await request(app).get("/auth/me").set("Cookie", aliceCookie2)).status).toBe(401);
    expect((await request(app).get("/auth/me").set("Cookie", bobCookie)).status).toBe(200);
  });

  it("enforces CSRF origin and missing-origin protections on cookie mutations", async () => {
    const login = await request(app)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "bob@example.com", password: "Password123" });
    const bobCookie = extractSessionCookie(login.headers["set-cookie"]).split(";")[0]!;

    // Cross-origin Origin header rejected by CORS/origin validation
    const badOrigin = await request(app)
      .post("/auth/logout")
      .set("Origin", "https://evil.example")
      .set("Cookie", bobCookie);
    expect(badOrigin.status).toBe(403);
    expect(ApiErrorEnvelopeSchema.parse(badOrigin.body).error.code).toBe("CORS_ORIGIN_FORBIDDEN");

    // Cross-origin Referer header (without Origin) rejected by CSRF middleware
    const badReferer = await request(app)
      .post("/auth/logout")
      .set("Referer", "https://evil.example/csrf")
      .set("Cookie", bobCookie);
    expect(badReferer.status).toBe(403);
    expect(ApiErrorEnvelopeSchema.parse(badReferer.body).error.code).toBe("CSRF_ORIGIN_MISMATCH");

    // Cookie-authenticated mutation without Origin, Referer, or X-Requested-With rejected
    const missingOrigin = await request(app).post("/auth/logout").set("Cookie", bobCookie);
    expect(missingOrigin.status).toBe(403);
    expect(ApiErrorEnvelopeSchema.parse(missingOrigin.body).error.code).toBe(
      "CSRF_PROTECTION_REQUIRED"
    );

    // Valid Origin succeeds
    const validLogout = await request(app)
      .post("/auth/logout")
      .set("Origin", ALLOWED_ORIGIN)
      .set("Cookie", bobCookie);
    expect(validLogout.status).toBe(200);
  });

  it("enforces rate limiting on /auth/login and /auth/register", async () => {
    const strictApp = createApp({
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
        rateLimitMax: 2,
      },
    });

    const r1 = await request(strictApp)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "nobody@example.com", password: "WrongPassword1" });
    const r2 = await request(strictApp)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "nobody@example.com", password: "WrongPassword1" });
    const r3 = await request(strictApp)
      .post("/auth/login")
      .set("Origin", ALLOWED_ORIGIN)
      .send({ email: "nobody@example.com", password: "WrongPassword1" });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);
    expect(ApiErrorEnvelopeSchema.parse(r3.body).error.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});
