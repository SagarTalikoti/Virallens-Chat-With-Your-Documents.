import { ViralLensLogo } from "@/components/brand-icons";

export default function Loading() {
  return (
    <div className="min-h-screen bg-surface-page" aria-busy="true" aria-label="Loading page">
      <div className="border-b border-line-subtle">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <ViralLensLogo />
          <div className="h-8 w-28 animate-pulse rounded-xl bg-surface-secondary" />
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-2xl space-y-4 text-center">
          <div className="mx-auto h-10 w-3/4 animate-pulse rounded-xl bg-surface-secondary" />
          <div className="mx-auto h-5 w-2/3 animate-pulse rounded-lg bg-surface-secondary" />
          <div className="mt-8 h-64 w-full animate-pulse rounded-2xl border border-line-subtle bg-surface-secondary/50" />
        </div>
      </div>
    </div>
  );
}
