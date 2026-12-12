import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BackendAuthNotice } from "@/components/backend-auth-notice";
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
  const [authObj, resolvedParams] = await Promise.all([auth(), searchParams]);
  if (!authObj.userId) {
    redirect("/sign-in");
  }
  const token = await authObj.getToken();

  const [session, initialDocuments, initialConversations] = await Promise.all([
    getServerSessionUserResult({
      getAuth: () =>
        Promise.resolve({
          userId: authObj.userId,
          getToken: () => (token ? Promise.resolve(token) : authObj.getToken()),
        }),
    }),
    token ? getServerDocuments(token) : Promise.resolve([]),
    token ? getServerConversations(token) : Promise.resolve([]),
  ]);

  if (session.status === "unauthenticated") {
    redirect("/sign-in");
  }
  if (session.status === "backend_unauthorized") {
    return <BackendAuthNotice detail={session.reason} />;
  }
  if (session.status === "waking") {
    return <BackendWakeNotice detail={session.reason} />;
  }
  const user = session.user;

  return (
    <AppShell
      user={user}
      fullBleed
      initialDocuments={initialDocuments}
      activeDocumentId={resolvedParams.documentId ?? null}
    >
      <RagWorkspace
        initialDocuments={initialDocuments}
        initialConversations={initialConversations}
        initialDocumentId={resolvedParams.documentId ?? null}
        initialConversationId={resolvedParams.conversationId ?? null}
      />
    </AppShell>
  );
}
