import { cookies } from "next/headers";
import { AuthResponseSchema, type AuthUser } from "@virallens/shared";

const API_BASE_URL =
  process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const SESSION_COOKIE_NAME = process.env.SESSION_COOKIE_NAME ?? "virallens_session";

export async function getServerSessionUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME);
  if (!sessionCookie?.value) {
    return null;
  }

  try {
    const res = await fetch(`${API_BASE_URL}/auth/me`, {
      method: "GET",
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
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
