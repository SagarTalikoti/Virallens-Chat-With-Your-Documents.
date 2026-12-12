import { describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(),
}));

import { getServerSessionUserResult } from "./server-auth";

describe("getServerSessionUserResult cold-start & loop prevention", () => {
  it("returns unauthenticated only when Clerk has no active userId", async () => {
    const noUser = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () => Promise.resolve({ userId: null, getToken: () => Promise.resolve(null) }),
      tokenRetryDelayMs: 0,
    });
    expect(noUser).toEqual({ status: "unauthenticated" });
  });

  it("returns backend_unauthorized instead of redirecting when Clerk userId exists but API returns 401/403", async () => {
    const unauthorized = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () =>
        Promise.resolve({ userId: "user_1", getToken: () => Promise.resolve("jwt_1") }),
      fetchFn: () => Promise.resolve(new Response(null, { status: 401 })),
      tokenRetryDelayMs: 0,
    });
    expect(unauthorized.status).toBe("backend_unauthorized");
  });

  it("retries transient null token after sign-up and returns waking instead of looping to /sign-in", async () => {
    const getToken = vi.fn().mockResolvedValue(null);
    const result = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () => Promise.resolve({ userId: "user_1", getToken }),
      tokenRetryDelayMs: 1,
    });
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("waking");
  });

  it("returns waking when backend times out or returns 503 during cold start", async () => {
    const waking503 = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () =>
        Promise.resolve({ userId: "user_1", getToken: () => Promise.resolve("jwt_1") }),
      fetchFn: () => Promise.resolve(new Response("Starting", { status: 503 })),
      tokenRetryDelayMs: 0,
    });
    expect(waking503.status).toBe("waking");

    const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    const wakingTimeout = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () =>
        Promise.resolve({ userId: "user_1", getToken: () => Promise.resolve("jwt_1") }),
      fetchFn: () => Promise.reject(timeoutErr),
      tokenRetryDelayMs: 0,
    });
    expect(wakingTimeout.status).toBe("waking");
  });

  it("returns authenticated user when backend returns valid AuthResponse", async () => {
    const authed = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () =>
        Promise.resolve({ userId: "user_1", getToken: () => Promise.resolve("jwt_1") }),
      fetchFn: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              user: {
                id: "user_1",
                email: "eval@example.com",
                name: "Evaluator",
                createdAt: "2026-12-11T00:00:00.000Z",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        ),
      tokenRetryDelayMs: 0,
    });

    expect(authed.status).toBe("authenticated");
  });
});
