import { ViralLensLogo, ViralLensRoundMark } from "@/components/brand-icons";

function SidebarSkeleton({ activeKey }: { activeKey: "dashboard" | "workspace" | "settings" }) {
  return (
    <aside className="hidden w-[252px] shrink-0 flex-col border-r border-line-subtle bg-surface-page lg:flex">
      <div className="flex h-14 items-center justify-between border-b border-line-subtle px-4">
        <ViralLensLogo />
        <div className="h-6 w-6 animate-pulse rounded-md bg-surface-secondary" />
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-3">
        <div className="space-y-1.5">
          {(["dashboard", "workspace", "settings"] as const).map((key) => (
            <div
              key={key}
              className={`h-9 rounded-xl ${
                activeKey === key
                  ? "border border-[#E2E4F5] bg-gradient-to-r from-[#EEF0FF] via-[#F6F5FF] to-white"
                  : "animate-pulse bg-surface-secondary/70"
              }`}
            />
          ))}
        </div>

        <div className="mt-5 border-t border-line-subtle pt-4">
          <div className="mb-3 flex items-center justify-between px-2">
            <div className="h-3 w-14 animate-pulse rounded bg-surface-secondary" />
            <div className="h-5 w-14 animate-pulse rounded-lg bg-[#F5F3FF]" />
          </div>
          <div className="space-y-2.5 px-1">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="flex items-center gap-2.5 rounded-xl px-2 py-2">
                <div className="h-6 w-6 shrink-0 animate-pulse rounded-md bg-surface-secondary" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-3/4 animate-pulse rounded bg-surface-secondary" />
                  <div className="h-2.5 w-1/2 animate-pulse rounded bg-surface-secondary" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="border-t border-line-subtle p-3">
        <div className="flex items-center gap-2.5 rounded-2xl border border-[#EAEDF6] bg-[#FAFBFD] px-2.5 py-2.5">
          <div className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-surface-secondary" />
          <div className="flex-1 space-y-1.5">
            <div className="h-3 w-24 animate-pulse rounded bg-surface-secondary" />
            <div className="h-2.5 w-32 animate-pulse rounded bg-surface-secondary" />
          </div>
        </div>
      </div>
    </aside>
  );
}

function MobileHeaderSkeleton() {
  return (
    <header className="flex h-14 items-center justify-between border-b border-line-subtle bg-surface-page px-4 lg:hidden">
      <ViralLensLogo />
      <div className="h-9 w-9 animate-pulse rounded-lg border border-line-subtle bg-surface-secondary" />
    </header>
  );
}

export function RouteTransitionLoader({ label = "Loading view..." }: { label?: string }) {
  return (
    <div
      className="flex min-h-[260px] flex-1 flex-col items-center justify-center p-8 text-center animate-vl-fade-up"
      aria-busy="true"
      aria-label={label}
    >
      <div className="relative flex h-14 w-14 items-center justify-center">
        <span
          className="absolute inset-0 rounded-full border-2 border-[#E6E9F6] border-t-[#4312EE] border-r-[#0EA5E9] animate-vl-ring-spin"
          aria-hidden="true"
        />
        <ViralLensRoundMark size={30} />
      </div>
      <p className="mt-3 text-xs font-medium text-ink-secondary">{label}</p>
    </div>
  );
}

export function DocumentViewerSkeleton() {
  return (
    <div
      className="flex h-full flex-col bg-surface-shell"
      aria-busy="true"
      aria-label="Loading document preview"
    >
      <div className="flex items-center justify-between border-b border-line-subtle bg-surface-page px-3 py-2">
        <div className="flex items-center gap-2">
          <div className="h-6 w-20 animate-pulse rounded-lg bg-surface-secondary" />
          <div className="h-6 w-28 animate-pulse rounded-lg bg-surface-secondary" />
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-6 w-12 animate-pulse rounded-lg bg-surface-secondary" />
          <div className="h-6 w-16 animate-pulse rounded-lg bg-surface-secondary" />
        </div>
      </div>

      <div className="flex-1 overflow-hidden p-4 sm:p-6">
        <div className="mx-auto max-w-[600px] space-y-4 rounded-xl border border-line-subtle bg-surface-page p-6 shadow-[0_3px_14px_rgba(15,23,42,0.05)]">
          <div className="h-5 w-2/3 animate-pulse rounded bg-surface-secondary" />
          <div className="space-y-2.5 pt-2">
            <div className="h-3 w-full animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-11/12 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-full animate-pulse rounded bg-surface-secondary" />
          </div>
          <div className="h-28 w-full animate-pulse rounded-lg bg-surface-secondary/80" />
          <div className="space-y-2.5">
            <div className="h-3 w-10/12 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-full animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-3/4 animate-pulse rounded bg-surface-secondary" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function DashboardRouteSkeleton() {
  return (
    <div
      className="min-h-screen bg-surface-shell lg:flex"
      aria-busy="true"
      aria-label="Loading dashboard"
    >
      <SidebarSkeleton activeKey="dashboard" />
      <div className="min-w-0 flex-1">
        <MobileHeaderSkeleton />
        <main className="vl-dashboard-ambient flex min-h-[calc(100vh-3.5rem)] items-center justify-center px-4 py-8 sm:px-6 lg:min-h-screen lg:px-8">
          <div className="w-full max-w-[760px] space-y-6">
            <div className="space-y-3 text-center">
              <div className="mx-auto h-9 w-80 animate-pulse rounded-xl bg-white/80" />
              <div className="mx-auto h-4 w-96 max-w-full animate-pulse rounded-lg bg-white/70" />
            </div>
            <div className="rounded-[28px] border border-[#E2E6F3] bg-white/90 p-3 shadow-[0_22px_56px_rgba(67,18,238,0.06)]">
              <div className="flex flex-col items-center rounded-[20px] border border-dashed border-[#D3D8EA] px-6 py-12">
                <div className="h-24 w-28 animate-pulse rounded-2xl bg-surface-secondary" />
                <div className="mt-4 h-11 w-56 animate-pulse rounded-2xl bg-[#EEF0FF]" />
                <div className="mt-5 h-3 w-72 max-w-full animate-pulse rounded bg-surface-secondary" />
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export function WorkspaceRouteSkeleton() {
  return (
    <div
      className="min-h-screen bg-surface-shell lg:flex lg:h-screen lg:overflow-hidden"
      aria-busy="true"
      aria-label="Loading workspace"
    >
      <SidebarSkeleton activeKey="workspace" />
      <div className="flex min-w-0 flex-1 flex-col bg-surface-page">
        <MobileHeaderSkeleton />
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
          <div className="hidden min-h-0 flex-col border-r border-line-subtle lg:col-span-6 lg:flex">
            <div className="flex h-11 items-center justify-between border-b border-line-subtle px-4">
              <div className="h-4 w-48 animate-pulse rounded bg-surface-secondary" />
              <div className="h-7 w-20 animate-pulse rounded-lg bg-surface-secondary" />
            </div>
            <div className="min-h-0 flex-1">
              <DocumentViewerSkeleton />
            </div>
          </div>

          <div className="flex min-h-0 flex-col lg:col-span-6">
            <div className="flex h-11 items-center justify-between border-b border-line-subtle px-4">
              <div className="flex items-center gap-2">
                <div className="h-7 w-36 animate-pulse rounded-lg bg-surface-secondary" />
                <div className="h-7 w-28 animate-pulse rounded-lg bg-surface-secondary" />
              </div>
              <div className="h-7 w-20 animate-pulse rounded-lg bg-surface-secondary" />
            </div>

            <div className="flex flex-1 flex-col items-center justify-center px-6">
              <div className="w-full max-w-md space-y-4 rounded-3xl border border-line-subtle bg-surface-secondary/50 p-7">
                <div className="mx-auto h-11 w-11 animate-pulse rounded-full bg-surface-secondary" />
                <div className="mx-auto h-4 w-52 animate-pulse rounded bg-surface-secondary" />
                <div className="mx-auto h-3 w-64 animate-pulse rounded bg-surface-secondary" />
              </div>
            </div>

            <div className="px-6 pb-4 pt-2">
              <div className="h-24 w-full animate-pulse rounded-[24px] border border-line-subtle bg-surface-secondary/60" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsRouteSkeleton() {
  return (
    <div
      className="min-h-screen bg-surface-shell lg:flex"
      aria-busy="true"
      aria-label="Loading settings"
    >
      <SidebarSkeleton activeKey="settings" />
      <div className="min-w-0 flex-1">
        <MobileHeaderSkeleton />
        <main className="px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto max-w-5xl space-y-6">
            <div className="space-y-2">
              <div className="h-8 w-44 animate-pulse rounded-lg bg-white" />
              <div className="h-4 w-72 animate-pulse rounded bg-white/80" />
            </div>
            <div className="h-48 w-full animate-pulse rounded-2xl border border-line-subtle bg-surface-page" />
            <div className="h-40 w-full animate-pulse rounded-2xl border border-line-subtle bg-surface-page" />
          </div>
        </main>
      </div>
    </div>
  );
}
