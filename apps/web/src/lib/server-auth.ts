import { auth } from "@clerk/nextjs/server";
import { AuthResponseSchema, type AuthUser } from "@virallens/shared";
import { getServerApiUrl } from "./env";

export type ServerSessionResult =
  | { status: "authenticated"; user: AuthUser }
  | { status: "unauthenticated" }
  | { status: "waking"; reason: string };

export interface ServerSessionDeps {
  getAuth?: () => Promise<{ userId: string | null; getToken: () => Promise<string | null> }>;
  fetchFn?: typeof fetch;
  apiBaseUrl?: string;
  timeoutMs?: number;
}

const DEFAULT_SSR_AUTH_TIMEOUT_MS = 15_000;

export async function getServerSessionUserResult(
  deps: ServerSessionDeps = {}
): Promise<ServerSessionResult> {
  const apiBaseUrl = deps.apiBaseUrl ?? getServerApiUrl();
  const getAuth = deps.getAuth ?? auth;
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_SSR_AUTH_TIMEOUT_MS;

  const authObj = await getAuth();
  if (!authObj.userId) {
    return { status: "unauthenticated" };
  }

  const token = await authObj.getToken();
  if (!token) {
    return { status: "unauthenticated" };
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

    if (res.status === 401) {
      return { status: "unauthenticated" };
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      return {
        status: "waking",
        reason: `Backend API returned HTTP ${res.status} while starting up.`,
      };
    }
    if (!res.ok) {
      throw new Error(
        `Backend API /api/auth/me returned HTTP ${res.status}. Verify API health, DATABASE_URL, and CORS/Clerk alignment.`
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
    if (result.status === "waking") {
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
