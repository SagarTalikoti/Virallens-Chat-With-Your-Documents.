import { HealthLiveResponseSchema } from "@virallens/shared";
import { CheckCircle2, FileText, ShieldCheck, AlertCircle } from "lucide-react";

export const dynamic = "force-dynamic";

async function fetchApiLiveStatus(): Promise<{ reachable: boolean; timestamp?: string }> {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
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
    if (!parsed.success) {
      return { reachable: false };
    }
    return { reachable: true, timestamp: parsed.data.timestamp };
  } catch {
    return { reachable: false };
  }
}

export default async function HomePage() {
  const apiStatus = await fetchApiLiveStatus();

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

          <div
            className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-surface-secondary px-3 py-1 text-xs font-medium text-ink-secondary"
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
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-16">
        <div className="max-w-2xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-md border border-line-subtle bg-surface-secondary px-2.5 py-1 text-xs font-medium text-ink-secondary">
            <ShieldCheck className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
            <span>Stage 2 Foundation · Workspace Configured</span>
          </div>

          <h1 className="text-3xl font-semibold tracking-tight text-ink-primary sm:text-4xl">
            Grounded document intelligence with verifiable page citations.
          </h1>

          <p className="text-base leading-7 text-ink-secondary">
            ViralLens workspace foundation is initialized with Next.js App Router, strict
            TypeScript, shared Zod contracts, and a modular Express API. Authentication, PDF
            ingestion, vector indexing, and the two-panel citation workspace will be built in
            subsequent stages.
          </p>

          <div className="rounded-lg border border-line-subtle bg-surface-secondary p-5">
            <h2 className="text-sm font-semibold text-ink-primary">Core Design Principles</h2>
            <ul className="mt-3 space-y-2 text-sm text-ink-secondary">
              <li>• Tenant-isolated storage and retrieval scoped strictly to active versions.</li>
              <li>• Page-tracked PDF extraction with honest insufficient-evidence responses.</li>
              <li>• Minimal, high-clarity interface built for serious document review.</li>
            </ul>
          </div>
        </div>
      </main>
    </div>
  );
}
