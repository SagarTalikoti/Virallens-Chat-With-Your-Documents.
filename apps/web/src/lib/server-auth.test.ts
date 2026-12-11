import { describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(),
}));

import { getServerSessionUserResult } from "./server-auth";

describe("getServerSessionUserResult cold-start resilience", () => {
  it("returns unauthenticated when Clerk has no active userId or returns 401", async () => {
    const noUser = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () => Promise.resolve({ userId: null, getToken: () => Promise.resolve(null) }),
    });
    expect(noUser).toEqual({ status: "unauthenticated" });

    const unauthorized = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () =>
        Promise.resolve({ userId: "user_1", getToken: () => Promise.resolve("jwt_1") }),
      fetchFn: () => Promise.resolve(new Response(null, { status: 401 })),
    });
    expect(unauthorized).toEqual({ status: "unauthenticated" });
  });

  it("returns waking when backend times out or returns 503 during Render cold start", async () => {
    const waking503 = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () =>
        Promise.resolve({ userId: "user_1", getToken: () => Promise.resolve("jwt_1") }),
      fetchFn: () => Promise.resolve(new Response("Starting", { status: 503 })),
    });
    expect(waking503.status).toBe("waking");

    const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    const wakingTimeout = await getServerSessionUserResult({
      apiBaseUrl: "https://api.example.com",
      getAuth: () =>
        Promise.resolve({ userId: "user_1", getToken: () => Promise.resolve("jwt_1") }),
      fetchFn: () => Promise.reject(timeoutErr),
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
    });

    expect(authed.status).toBe("authenticated");
  });
});
