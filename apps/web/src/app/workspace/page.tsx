import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText } from "lucide-react";
import { LogoutButton } from "@/components/logout-button";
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
    redirect("/login");
  }

  const [initialDocuments, initialConversations, resolvedParams] = await Promise.all([
    getServerDocuments(),
    getServerConversations(),
    searchParams,
  ]);

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-surface-page text-ink-primary">
      <header className="border-b border-line-subtle bg-surface-page">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3">
          <div className="flex flex-wrap items-center gap-3 sm:gap-6">
            <Link href="/dashboard" className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-primary text-white">
                <FileText className="h-4 w-4" aria-hidden="true" />
              </div>
              <span className="text-base font-semibold tracking-tight text-ink-primary">
                ViralLens
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="flex items-center gap-1">
              <Link
                href="/dashboard"
                className="rounded-md px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink-primary sm:px-3 sm:py-1.5 sm:text-sm"
              >
                Library
              </Link>
              <Link
                href="/workspace"
                className="rounded-md bg-brand-tint px-2.5 py-1 text-xs font-medium text-brand-primary sm:px-3 sm:py-1.5 sm:text-sm"
              >
                Evidence Workspace
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-4">
            <span className="hidden text-sm text-ink-secondary sm:inline">{user.email}</span>
            <LogoutButton />
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1">
        <RagWorkspace
          initialDocuments={initialDocuments}
          initialConversations={initialConversations}
          initialDocumentId={resolvedParams.documentId ?? null}
          initialConversationId={resolvedParams.conversationId ?? null}
        />
      </main>
    </div>
  );
}
