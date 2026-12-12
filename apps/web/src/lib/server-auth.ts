import { auth } from "@clerk/nextjs/server";
import { AuthResponseSchema, type AuthUser } from "@virallens/shared";
import { getServerApiUrl } from "./env";

export type ServerSessionResult =
  | { status: "authenticated"; user: AuthUser }
  | { status: "unauthenticated" }
  | { status: "waking"; reason: string }
  | { status: "backend_unauthorized"; reason: string };

export interface ServerSessionDeps {
  getAuth?: () => Promise<{ userId: string | null; getToken: () => Promise<string | null> }>;
  fetchFn?: typeof fetch;
  apiBaseUrl?: string;
  timeoutMs?: number;
  tokenRetryDelayMs?: number;
}

const DEFAULT_SSR_AUTH_TIMEOUT_MS = 15_000;

export async function getServerSessionUserResult(
  deps: ServerSessionDeps = {}
): Promise<ServerSessionResult> {
  const apiBaseUrl = deps.apiBaseUrl ?? getServerApiUrl();
  const getAuth = deps.getAuth ?? auth;
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_SSR_AUTH_TIMEOUT_MS;
  const tokenRetryDelayMs = deps.tokenRetryDelayMs ?? 150;

  const authObj = await getAuth();
  if (!authObj.userId) {
    return { status: "unauthenticated" };
  }

  let token = await authObj.getToken();
  if (!token && tokenRetryDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, tokenRetryDelayMs));
    token = await authObj.getToken();
  }
  if (!token) {
    // Clerk userId exists (signed in), so never redirect back to /sign-in (which causes a loop).
    return {
      status: "waking",
      reason: "Finishing Clerk session token initialization...",
    };
  }

  try {
    const res = await fetchFn(`${apiBaseUrl}/api/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    const isProd = process.env.NODE_ENV === "production";
    if (res.status === 401 || res.status === 403) {
      return {
        status: "backend_unauthorized",
        reason: isProd
          ? "Your session could not be verified with the backend service. Please sign out and sign in again."
          : "Your Clerk browser session is active, but the Express API rejected the JWT (HTTP " +
            String(res.status) +
            "). Confirm backend and frontend Clerk keys match your active instance.",
      };
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      return {
        status: "waking",
        reason: isProd
          ? "The backend service is starting up. Please retry in a few seconds."
          : `Backend API returned HTTP ${res.status} while starting up.`,
      };
    }
    if (!res.ok) {
      throw new Error(
        isProd
          ? `Backend API returned an unexpected status (${res.status}).`
          : `Backend API /api/auth/me returned HTTP ${res.status}. Verify API health and configuration.`
      );
    }

    const json: unknown = await res.json();
    const parsed = AuthResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new Error("Unexpected /api/auth/me response payload from backend API.");
    }
    return { status: "authenticated", user: parsed.data.user };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === "TimeoutError" ||
        err.name === "AbortError" ||
        err.name === "TypeError" ||
        /fetch failed|network|ECONNREFUSED|ETIMEDOUT/i.test(err.message))
    ) {
      return {
        status: "waking",
        reason: err.message || "Backend API is waking up from idle sleep.",
      };
    }
    throw err instanceof Error
      ? err
      : new Error("Unable to reach backend API for session verification.");
  }
}

export async function getServerSessionUser(
  options: { allowBackendFailure?: boolean } = {}
): Promise<AuthUser | null> {
  try {
    const result = await getServerSessionUserResult();
    if (result.status === "authenticated") {
      return result.user;
    }
    if (result.status === "waking" || result.status === "backend_unauthorized") {
      if (options.allowBackendFailure) return null;
      throw new Error(result.reason);
    }
    return null;
  } catch (err) {
    if (options.allowBackendFailure) {
      return null;
    }
    throw err;
  }
}
