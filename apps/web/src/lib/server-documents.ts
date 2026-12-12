import { auth } from "@clerk/nextjs/server";
import {
  ConversationListResponseSchema,
  DeletionJobListResponseSchema,
  DocumentListResponseSchema,
  type ConversationSummary,
  type DeletionJobSummary,
  type DocumentListItem,
} from "@virallens/shared";
import { getServerApiUrl } from "./env";

async function fetchAuthedJson<T>(
  endpoint: string,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  prefetchedToken?: string | null
): Promise<T | null> {
  const apiBaseUrl = getServerApiUrl();
  try {
    let token = prefetchedToken ?? null;
    if (!token) {
      const authObj = await auth();
      if (!authObj.userId) {
        return null;
      }
      token = await authObj.getToken();
    }
    if (!token) {
      return null;
    }

    const res = await fetch(`${apiBaseUrl}${endpoint}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      return null;
    }
    const json: unknown = await res.json();
    const parsed = schema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function getServerDocuments(
  prefetchedToken?: string | null
): Promise<DocumentListItem[]> {
  const data = await fetchAuthedJson("/api/documents", DocumentListResponseSchema, prefetchedToken);
  return data?.documents ?? [];
}

export async function getServerConversations(
  prefetchedToken?: string | null
): Promise<ConversationSummary[]> {
  const data = await fetchAuthedJson(
    "/api/conversations",
    ConversationListResponseSchema,
    prefetchedToken
  );
  return data?.conversations ?? [];
}

export async function getServerDeletionJobs(
  prefetchedToken?: string | null
): Promise<DeletionJobSummary[]> {
  const data = await fetchAuthedJson(
    "/api/documents/deletions",
    DeletionJobListResponseSchema,
    prefetchedToken
  );
  return data?.jobs ?? [];
}
