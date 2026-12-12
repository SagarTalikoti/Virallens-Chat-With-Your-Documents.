import { RagWorkspace } from "@/components/rag-workspace";

export const dynamic = "force-dynamic";

export default async function WorkspacePage({
  searchParams,
}: {
  searchParams: Promise<{ documentId?: string; conversationId?: string }>;
}) {
  const resolvedParams = await searchParams;

  return (
    <RagWorkspace
      initialDocumentId={resolvedParams.documentId ?? null}
      initialConversationId={resolvedParams.conversationId ?? null}
    />
  );
}
