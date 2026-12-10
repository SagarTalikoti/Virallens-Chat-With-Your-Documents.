export default function DashboardLoading() {
  return (
    <div className="min-h-screen bg-surface-page" aria-busy="true" aria-label="Loading dashboard">
      <div className="border-b border-line-subtle">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="h-8 w-28 animate-pulse rounded bg-surface-secondary" />
          <div className="h-8 w-24 animate-pulse rounded bg-surface-secondary" />
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-6 py-10">
        <div className="space-y-6">
          <div className="h-10 w-64 animate-pulse rounded bg-surface-secondary" />
          <div className="h-28 w-full animate-pulse rounded-lg bg-surface-secondary" />
        </div>
      </div>
    </div>
  );
}
