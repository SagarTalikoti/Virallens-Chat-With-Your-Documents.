import { auth } from "@clerk/nextjs/server";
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

async function fetchAuthedJson<T>(
  endpoint: string,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } }
): Promise<T | null> {
  try {
    const authObj = await auth();
    if (!authObj.userId) {
      return null;
    }
    const token = await authObj.getToken();
    if (!token) {
      return null;
    }

    const res = await fetch(`${API_BASE_URL}${endpoint}`, {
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
