import { redirect } from "next/navigation";
import { FileText, ShieldCheck, UserCheck } from "lucide-react";
import { LogoutButton } from "@/components/logout-button";
import { getServerSessionUser } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/login");
  }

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
        <div className="space-y-6">
          <div className="flex flex-col justify-between gap-4 border-b border-line-subtle pb-6 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">
                Welcome, {user.name}
              </h1>
              <p className="mt-1 text-sm text-ink-secondary">
                Your authenticated session is active and isolated to your account.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-surface-secondary px-3 py-1 text-xs font-medium text-ink-secondary">
              <UserCheck className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
              <span>Authenticated Session</span>
            </div>
          </div>

          <section className="rounded-lg border border-line-subtle bg-surface-secondary p-6">
            <div className="flex items-start gap-3">
              <ShieldCheck
                className="mt-0.5 h-5 w-5 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <div className="space-y-1.5">
                <h2 className="text-sm font-semibold text-ink-primary">
                  Private Document Workspace
                </h2>
                <p className="text-sm leading-6 text-ink-secondary">
                  Account isolation is active for{" "}
                  <span className="font-medium text-ink-primary">{user.email}</span>. Document
                  uploads, processing status, library management, and grounded Q&amp;A will be
                  connected in the upcoming stages.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
