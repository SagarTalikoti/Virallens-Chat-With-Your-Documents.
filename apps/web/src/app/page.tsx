import Link from "next/link";
import { HealthLiveResponseSchema } from "@virallens/shared";
import { AlertCircle, ArrowRight, CheckCircle2, FileText, ShieldCheck } from "lucide-react";
import { getServerApiUrl } from "@/lib/env";
import { getServerSessionUser } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

async function fetchApiLiveStatus(): Promise<{ reachable: boolean }> {
  const apiUrl = getServerApiUrl();
  try {
    const res = await fetch(`${apiUrl}/health/live`, {
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) {
      return { reachable: false };
    }
    const json: unknown = await res.json();
    const parsed = HealthLiveResponseSchema.safeParse(json);
    return { reachable: parsed.success };
  } catch {
    return { reachable: false };
  }
}

export default async function HomePage() {
  const [apiStatus, user] = await Promise.all([
    fetchApiLiveStatus(),
    getServerSessionUser({ allowBackendFailure: true }),
  ]);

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

          <div className="flex items-center gap-3">
            <div
              className="hidden items-center gap-2 rounded-full border border-line-subtle bg-surface-secondary px-3 py-1 text-xs font-medium text-ink-secondary sm:inline-flex"
              aria-live="polite"
            >
              {apiStatus.reachable ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                  <span>API reachable</span>
                </>
              ) : (
                <>
                  <AlertCircle className="h-3.5 w-3.5 text-status-warning" aria-hidden="true" />
                  <span>API offline</span>
                </>
              )}
            </div>

            {user ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-md bg-brand-primary px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
              >
                <span>Dashboard</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href="/sign-in"
                  className="rounded-md border border-line-subtle bg-surface-page px-3.5 py-2 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                >
                  Sign in
                </Link>
                <Link
                  href="/sign-up"
                  className="rounded-md bg-brand-primary px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                >
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-16">
        <div className="max-w-2xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-md border border-line-subtle bg-surface-secondary px-2.5 py-1 text-xs font-medium text-ink-secondary">
            <ShieldCheck className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
            <span>Grounded Document Intelligence</span>
          </div>

          <h1 className="text-3xl font-semibold tracking-tight text-ink-primary sm:text-4xl">
            Ask questions about your PDFs with verifiable page citations.
          </h1>

          <p className="text-base leading-7 text-ink-secondary">
            Upload documents into private storage, query active versions using hybrid retrieval, and
            inspect exact source passages before trusting an answer.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            {user ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-md bg-brand-primary px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
              >
                <span>Open Dashboard</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href="/sign-up"
                  className="inline-flex items-center gap-2 rounded-md bg-brand-primary px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                >
                  <span>Get started</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/sign-in"
                  className="inline-flex items-center rounded-md border border-line-subtle bg-surface-page px-4 py-2.5 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
                >
                  <span>Sign in</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
