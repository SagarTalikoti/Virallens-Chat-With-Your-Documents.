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
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } }
): Promise<T | null> {
  const apiBaseUrl = getServerApiUrl();
  try {
    const authObj = await auth();
    if (!authObj.userId) {
      return null;
    }
    const token = await authObj.getToken();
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

export async function getServerDocuments(): Promise<DocumentListItem[]> {
  const data = await fetchAuthedJson("/api/documents", DocumentListResponseSchema);
  return data?.documents ?? [];
}

export async function getServerConversations(): Promise<ConversationSummary[]> {
  const data = await fetchAuthedJson("/api/conversations", ConversationListResponseSchema);
  return data?.conversations ?? [];
}

export async function getServerDeletionJobs(): Promise<DeletionJobSummary[]> {
  const data = await fetchAuthedJson("/api/documents/deletions", DeletionJobListResponseSchema);
  return data?.jobs ?? [];
}
