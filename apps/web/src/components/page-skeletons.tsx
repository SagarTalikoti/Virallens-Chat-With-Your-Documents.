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

export function PreparingDocumentGraphic({ label = "Preparing..." }: { label?: string }) {
  return (
    <div
      className="flex h-full min-h-[260px] w-full flex-col items-center justify-center bg-white p-8 text-center"
      aria-busy="true"
      aria-label={label}
    >
      <div className="relative h-14 w-16 select-none" aria-hidden="true">
        {/* Back translucent sheets (trail right, matching stacked page flip card) */}
        <div className="animate-vl-doc-trail-2 absolute left-5 top-1 h-12 w-10 rounded-[7px] bg-[#FCA5A5]/70" />
        <div className="animate-vl-doc-trail-1 absolute left-3.5 top-0.5 h-12 w-10 rounded-[7px] bg-[#F87171]/80" />
        {/* Front coral-red document sheet with crisp lines */}
        <div className="animate-vl-doc-front relative left-1.5 top-0 flex h-12 w-10 flex-col justify-center gap-1.5 rounded-[7px] bg-[#F24B4B] px-2 shadow-[0_6px_16px_rgba(242,75,75,0.22)]">
          <span className="h-[2.5px] w-full rounded-full bg-white/85" />
          <span className="h-[2.5px] w-full rounded-full bg-white/85" />
          <span className="h-[2.5px] w-full rounded-full bg-white/85" />
          <span className="h-[2.5px] w-3/5 rounded-full bg-white/85" />
        </div>
      </div>
      <p className="mt-3 text-[13px] font-medium tracking-[-0.01em] text-[#334155]">{label}</p>
    </div>
  );
}

export function ChatConversationSkeleton() {
  return (
    <div
      className="flex h-full flex-col bg-white p-6 sm:p-7"
      aria-busy="true"
      aria-label="Loading conversation"
    >
      <div className="space-y-8">
        {[0, 1].map((block) => (
          <div key={block} className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="h-6 w-6 shrink-0 animate-pulse rounded-full bg-[#EAECEF]" />
              <div className="h-5 w-36 animate-pulse rounded-md bg-gradient-to-r from-[#ECEEF2] via-[#F4F6F9] to-[#ECEEF2]" />
            </div>
            <div className="space-y-2.5 pl-9">
              {[0, 1, 2, 3, 4].map((line) => (
                <div
                  key={line}
                  className="h-[18px] w-full animate-pulse rounded-md bg-gradient-to-r from-[#EBEDF1] via-[#F5F7FA] to-[#EBEDF1]"
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DocumentViewerSkeleton({ label = "Preparing..." }: { label?: string }) {
  return (
    <div
      className="flex h-full flex-col bg-white"
      aria-busy="true"
      aria-label="Loading document preview"
    >
      <PreparingDocumentGraphic label={label} />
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
          <div className="hidden min-h-0 flex-col border-r border-line-subtle bg-white lg:col-span-6 lg:flex">
            <DocumentViewerSkeleton />
          </div>

          <div className="flex min-h-0 flex-col bg-white lg:col-span-6">
            <ChatConversationSkeleton />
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
