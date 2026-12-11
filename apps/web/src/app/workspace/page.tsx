import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BackendWakeNotice } from "@/components/backend-wake-notice";
import { RagWorkspace } from "@/components/rag-workspace";
import { getServerSessionUserResult } from "@/lib/server-auth";
import { getServerConversations, getServerDocuments } from "@/lib/server-documents";

export const dynamic = "force-dynamic";

export default async function WorkspacePage({
  searchParams,
}: {
  searchParams: Promise<{ documentId?: string; conversationId?: string }>;
}) {
  const session = await getServerSessionUserResult();
  if (session.status === "unauthenticated") {
    redirect("/sign-in");
  }
  if (session.status === "waking") {
    return <BackendWakeNotice detail={session.reason} />;
  }
  const user = session.user;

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
