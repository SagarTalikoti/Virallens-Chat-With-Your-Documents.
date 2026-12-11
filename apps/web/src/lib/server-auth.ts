import { auth } from "@clerk/nextjs/server";
import { AuthResponseSchema, type AuthUser } from "@virallens/shared";
import { getServerApiUrl } from "./env";

export async function getServerSessionUser(
  options: { allowBackendFailure?: boolean } = {}
): Promise<AuthUser | null> {
  const apiBaseUrl = getServerApiUrl();
  const authObj = await auth();
  if (!authObj.userId) {
    return null;
  }

  const token = await authObj.getToken();
  if (!token) {
    return null;
  }

  try {
    const res = await fetch(`${apiBaseUrl}/api/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (res.status === 401) {
      return null;
    }
    if (!res.ok) {
      if (options.allowBackendFailure) return null;
      throw new Error(
        `Backend API /api/auth/me returned HTTP ${res.status}. Verify API health, DATABASE_URL, and CORS/Clerk alignment.`
      );
    }

    const json: unknown = await res.json();
    const parsed = AuthResponseSchema.safeParse(json);
    if (!parsed.success) {
      if (options.allowBackendFailure) return null;
      throw new Error("Unexpected /api/auth/me response payload from backend API.");
    }
    return parsed.data.user;
  } catch (err) {
    if (options.allowBackendFailure) {
      return null;
    }
    throw err instanceof Error
      ? err
      : new Error("Unable to reach backend API for session verification.");
  }
}
