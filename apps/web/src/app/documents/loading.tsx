export default function DocumentsLoading() {
  return (
    <div
      className="min-h-screen bg-surface-page p-8"
      aria-busy="true"
      aria-label="Loading documents"
    >
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="h-10 w-56 animate-pulse rounded bg-surface-secondary" />
        <div className="h-36 w-full animate-pulse rounded-lg bg-surface-secondary" />
        <div className="h-64 w-full animate-pulse rounded-lg bg-surface-secondary" />
      </div>
    </div>
  );
}
