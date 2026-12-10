export default function Loading() {
  return (
    <div className="min-h-screen bg-surface-page" aria-busy="true" aria-label="Loading page">
      <div className="border-b border-line-subtle">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="h-8 w-28 animate-pulse rounded bg-surface-secondary" />
          <div className="h-6 w-24 animate-pulse rounded-full bg-surface-secondary" />
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-6 py-16">
        <div className="max-w-2xl space-y-4">
          <div className="h-6 w-48 animate-pulse rounded bg-surface-secondary" />
          <div className="h-10 w-full animate-pulse rounded bg-surface-secondary" />
          <div className="h-20 w-5/6 animate-pulse rounded bg-surface-secondary" />
        </div>
      </div>
    </div>
  );
}
