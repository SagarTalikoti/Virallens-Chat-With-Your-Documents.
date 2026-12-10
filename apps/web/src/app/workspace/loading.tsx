export default function WorkspaceLoading() {
  return (
    <div className="flex min-h-screen flex-col bg-surface-page p-6">
      <div className="h-10 w-64 animate-pulse rounded bg-surface-secondary" />
      <div className="mt-6 grid flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="animate-pulse rounded-lg border border-line-subtle bg-surface-secondary lg:col-span-7" />
        <div className="animate-pulse rounded-lg border border-line-subtle bg-surface-secondary lg:col-span-5" />
      </div>
    </div>
  );
}
