import { auth } from "@clerk/nextjs/server";
import { AuthResponseSchema, type AuthUser } from "@virallens/shared";

const API_BASE_URL =
  process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export async function getServerSessionUser(): Promise<AuthUser | null> {
  try {
    const authObj = await auth();
    if (!authObj.userId) {
      return null;
    }

    const token = await authObj.getToken();
    if (!token) {
      return null;
    }

    const res = await fetch(`${API_BASE_URL}/api/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return null;
    }

    const json: unknown = await res.json();
    const parsed = AuthResponseSchema.safeParse(json);
    return parsed.success ? parsed.data.user : null;
  } catch {
    return null;
  }
}
