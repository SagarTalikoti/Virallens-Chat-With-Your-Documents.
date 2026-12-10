export default function SettingsLoading() {
  return (
    <div
      className="min-h-screen bg-surface-page p-8"
      aria-busy="true"
      aria-label="Loading settings"
    >
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="h-10 w-52 animate-pulse rounded bg-surface-secondary" />
        <div className="h-40 w-full animate-pulse rounded-lg bg-surface-secondary" />
        <div className="h-40 w-full animate-pulse rounded-lg bg-surface-secondary" />
      </div>
    </div>
  );
}
