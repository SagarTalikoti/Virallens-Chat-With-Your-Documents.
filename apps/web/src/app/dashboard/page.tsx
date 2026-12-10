import { redirect } from "next/navigation";
import { FileText, UserCheck } from "lucide-react";
import { DocumentWorkspace } from "@/components/document-workspace";
import { LogoutButton } from "@/components/logout-button";
import { getServerSessionUser } from "@/lib/server-auth";
import { getServerDocuments } from "@/lib/server-documents";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/login");
  }

  const initialDocuments = await getServerDocuments();

  return (
    <div className="min-h-screen bg-surface-page text-ink-primary">
      <header className="border-b border-line-subtle bg-surface-page">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-primary text-white">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="text-base font-semibold tracking-tight text-ink-primary">
              ViralLens
            </span>
          </div>

          <div className="flex items-center gap-4">
            <span className="hidden text-sm text-ink-secondary sm:inline">{user.email}</span>
            <LogoutButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-10">
        <div className="space-y-8">
          <div className="flex flex-col justify-between gap-4 border-b border-line-subtle pb-6 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">
                Welcome, {user.name}
              </h1>
              <p className="mt-1 text-sm text-ink-secondary">
                Upload and inspect documents in your isolated private workspace.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-surface-secondary px-3 py-1 text-xs font-medium text-ink-secondary tabular-nums">
              <UserCheck className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
              <span>{initialDocuments.length} documents</span>
            </div>
          </div>

          <DocumentWorkspace initialDocuments={initialDocuments} />
        </div>
      </main>
    </div>
  );
}
