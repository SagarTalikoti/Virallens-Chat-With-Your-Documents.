import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { RagWorkspace } from "@/components/rag-workspace";
import { getServerSessionUser } from "@/lib/server-auth";
import { getServerConversations, getServerDocuments } from "@/lib/server-documents";

export const dynamic = "force-dynamic";

export default async function WorkspacePage({
  searchParams,
}: {
  searchParams: Promise<{ documentId?: string; conversationId?: string }>;
}) {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/sign-in");
  }

  const [initialDocuments, initialConversations, resolvedParams] = await Promise.all([
    getServerDocuments(),
    getServerConversations(),
    searchParams,
  ]);

  return (
    <AppShell user={user} fullBleed>
      <RagWorkspace
        initialDocuments={initialDocuments}
        initialConversations={initialConversations}
        initialDocumentId={resolvedParams.documentId ?? null}
        initialConversationId={resolvedParams.conversationId ?? null}
      />
    </AppShell>
  );
}
