import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { parseEnv } from "../../config/env.js";
import { createLogger } from "../../lib/logger.js";

describe("health endpoints & env validation", () => {
  const logger = createLogger("silent");

  it("returns 200 on GET /health/live", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger,
      checkReadiness: () => Promise.resolve({ postgres: "up", pgvector: "up" }),
    });

    const res = await request(app).get("/health/live");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "ok",
      service: "virallens-api",
    });
    expect(typeof res.headers["x-request-id"]).toBe("string");
  });

  it("returns 200 on GET /health/ready when postgres and pgvector are up", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger,
      checkReadiness: () => Promise.resolve({ postgres: "up", pgvector: "up" }),
    });

    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "ok",
      checks: { postgres: "up", pgvector: "up" },
    });

    const aliasRes = await request(app).get("/ready");
    expect(aliasRes.status).toBe(200);
    expect(aliasRes.body).toMatchObject({
      status: "ok",
      checks: { postgres: "up", pgvector: "up" },
    });
  });

  it("returns 503 on GET /health/ready when database is down", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger,
      checkReadiness: () => Promise.resolve({ postgres: "down", pgvector: "down" }),
    });

    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: "degraded",
      checks: { postgres: "down", pgvector: "down" },
    });
  });

  it("returns standard error envelope on unknown routes", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger,
      checkReadiness: () => Promise.resolve({ postgres: "up", pgvector: "up" }),
    });

    const res = await request(app).get("/api/nonexistent");
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      error: {
        code: "ROUTE_NOT_FOUND",
        message: "Route not found.",
      },
    });
  });

  it("fails env validation when DATABASE_URL or Clerk keys are missing", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        CLERK_SECRET_KEY: "",
      })
    ).toThrow(/Invalid environment configuration/);
  });

  it("uses injected PORT over API_PORT when present", () => {
    const parsed = parseEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/virallens_test",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_example",
      CLERK_SECRET_KEY: "sk_test_example",
      PORT: "10000",
      API_PORT: "4000",
    });
    expect(parsed.API_PORT).toBe(10000);
  });
});
