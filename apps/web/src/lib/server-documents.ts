import { cookies } from "next/headers";
import {
  ConversationListResponseSchema,
  DeletionJobListResponseSchema,
  DocumentListResponseSchema,
  type ConversationSummary,
  type DeletionJobSummary,
  type DocumentListItem,
} from "@virallens/shared";

const API_BASE_URL =
  process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const SESSION_COOKIE_NAME = process.env.SESSION_COOKIE_NAME ?? "virallens_session";

export async function getServerDocuments(): Promise<DocumentListItem[]> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME);
  if (!sessionCookie?.value) {
    return [];
  }

  try {
    const res = await fetch(`${API_BASE_URL}/api/documents`, {
      method: "GET",
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return [];
    }

    const json: unknown = await res.json();
    const parsed = DocumentListResponseSchema.safeParse(json);
    return parsed.success ? parsed.data.documents : [];
  } catch {
    return [];
  }
}

export async function getServerConversations(): Promise<ConversationSummary[]> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME);
  if (!sessionCookie?.value) {
    return [];
  }

  try {
    const res = await fetch(`${API_BASE_URL}/api/conversations`, {
      method: "GET",
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return [];
    }

    const json: unknown = await res.json();
    const parsed = ConversationListResponseSchema.safeParse(json);
    return parsed.success ? parsed.data.conversations : [];
  } catch {
    return [];
  }
}

export async function getServerDeletionJobs(): Promise<DeletionJobSummary[]> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME);
  if (!sessionCookie?.value) {
    return [];
  }

  try {
    const res = await fetch(`${API_BASE_URL}/api/documents/deletions`, {
      method: "GET",
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return [];
    }

    const json: unknown = await res.json();
    const parsed = DeletionJobListResponseSchema.safeParse(json);
    return parsed.success ? parsed.data.jobs : [];
  } catch {
    return [];
  }
}
