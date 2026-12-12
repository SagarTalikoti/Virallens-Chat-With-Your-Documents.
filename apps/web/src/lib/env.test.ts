import { describe, expect, it } from "vitest";
import { getPublicApiUrl, getServerApiUrl, validateClerkVercelEnv } from "./env";

describe("Vercel & Next.js frontend environment validation", () => {
  it("uses http://localhost:4000 cleanly in local development when vars are unset", () => {
    const localEnv = { NODE_ENV: "development" };
    expect(getPublicApiUrl(localEnv)).toBe("http://localhost:4000");
    expect(getServerApiUrl(localEnv)).toBe("http://localhost:4000");
    expect(() => validateClerkVercelEnv(localEnv)).not.toThrow();
  });

  it("rejects missing or localhost API URLs on Vercel preview and production", () => {
    const vercelProd = { VERCEL: "1", VERCEL_ENV: "production" };
    expect(() => getPublicApiUrl(vercelProd)).toThrow(/NEXT_PUBLIC_API_URL/);
    expect(() => getServerApiUrl(vercelProd)).toThrow(/API_INTERNAL_URL/);

    expect(() =>
      getPublicApiUrl({
        VERCEL: "1",
        NEXT_PUBLIC_VERCEL_ENV: "production",
        NEXT_PUBLIC_API_URL: "http://localhost:4000",
      })
    ).toThrow(/localhost/);

    expect(() =>
      getServerApiUrl({
        VERCEL: "1",
        VERCEL_ENV: "preview",
        API_INTERNAL_URL: "http://127.0.0.1:4000",
      })
    ).toThrow(/localhost/);

    expect(
      getPublicApiUrl({
        VERCEL: "1",
        NEXT_PUBLIC_VERCEL_ENV: "production",
        NEXT_PUBLIC_API_URL: "https://virallens-api.fly.dev/",
      })
    ).toBe("https://virallens-api.fly.dev");

    const prevApiUrl = process.env.NEXT_PUBLIC_API_URL;
    try {
      process.env.NEXT_PUBLIC_API_URL = "https://virallens-api-47lg.onrender.com/";
      expect(getPublicApiUrl()).toBe("https://virallens-api-47lg.onrender.com");
    } finally {
      if (prevApiUrl === undefined) {
        delete process.env.NEXT_PUBLIC_API_URL;
      } else {
        process.env.NEXT_PUBLIC_API_URL = prevApiUrl;
      }
    }
  });

  it("enforces Clerk production live keys in Vercel production and rejects missing keys", () => {
    expect(() =>
      validateClerkVercelEnv({
        VERCEL: "1",
        VERCEL_ENV: "production",
      })
    ).toThrow(/NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY/);

    expect(() =>
      validateClerkVercelEnv({
        VERCEL: "1",
        VERCEL_ENV: "production",
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_123",
        CLERK_SECRET_KEY: "sk_test_123",
      })
    ).toThrow(/pk_live_/);

    expect(() =>
      validateClerkVercelEnv({
        VERCEL: "1",
        VERCEL_ENV: "production",
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_123",
        CLERK_SECRET_KEY: "sk_live_123",
      })
    ).not.toThrow();
  });
});
