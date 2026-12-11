import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BackendWakeNotice } from "@/components/backend-wake-notice";
import { DocumentWorkspace } from "@/components/document-workspace";
import { getServerSessionUserResult } from "@/lib/server-auth";
import { getServerDeletionJobs, getServerDocuments } from "@/lib/server-documents";

export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  const session = await getServerSessionUserResult();
  if (session.status === "unauthenticated") {
    redirect("/sign-in");
  }
  if (session.status === "waking") {
    return <BackendWakeNotice detail={session.reason} />;
  }
  const user = session.user;

  const [initialDocuments, initialDeletionJobs] = await Promise.all([
    getServerDocuments(),
    getServerDeletionJobs(),
  ]);

  return (
    <AppShell user={user}>
      <div className="space-y-6">
        <header className="border-b border-line-subtle pb-5">
          <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">Documents</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Upload supported files into private storage, monitor extraction and indexing, manage
            versions, or permanently delete records.
          </p>
        </header>

        <DocumentWorkspace
          initialDocuments={initialDocuments}
          initialDeletionJobs={initialDeletionJobs}
        />
      </div>
    </AppShell>
  );
}
