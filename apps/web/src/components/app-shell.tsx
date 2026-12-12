"use client";

import { useClerk } from "@clerk/nextjs";
import type { AuthUser, DocumentListItem } from "@virallens/shared";
import {
  Download,
  Home,
  LogOut,
  Menu,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { FileTypeBadge, ViralLensLogo } from "@/components/brand-icons";
import { RouteTransitionLoader } from "@/components/page-skeletons";
import { PortalProvider } from "@/components/portal-context";
import {
  deleteDocument,
  getAuthToken,
  getCachedDocumentsList,
  getDocumentDownloadEndpoint,
  listDocuments,
  prefetchDocumentPreview,
  prefetchPdfBinary,
  seedDocumentsCache,
} from "@/lib/api-client";

interface NavItem {
  href: string;
  label: string;
  key: "dashboard" | "workspace" | "settings";
  icon: typeof Home;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Home", key: "dashboard", icon: Home },
  { href: "/workspace", label: "Chat Workspace", key: "workspace", icon: MessageSquare },
  { href: "/settings", label: "Settings", key: "settings", icon: Settings },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

export function AppShell({
  user,
  children,
  fullBleed = false,
  ambient = false,
  initialDocuments,
  activeDocumentId,
}: {
  user: AuthUser;
  children: ReactNode;
  fullBleed?: boolean;
  ambient?: boolean;
  initialDocuments?: DocumentListItem[];
  activeDocumentId?: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { signOut } = useClerk();
  const [signingOut, setSigningOut] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [recentDocs, setRecentDocs] = useState<DocumentListItem[]>(
    () => initialDocuments ?? getCachedDocumentsList() ?? []
  );
  const [selectedRecentDocId, setSelectedRecentDocId] = useState<string | null>(
    activeDocumentId ?? null
  );
  const [openMenuDocId, setOpenMenuDocId] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [navigatingTarget, setNavigatingTarget] = useState<string | null>(null);

  const resolvedFullBleed = fullBleed || pathname.startsWith("/workspace");
  const resolvedAmbient = ambient || pathname === "/dashboard";

  useEffect(() => {
    setMobileOpen(false);
    setNavigatingTarget(null);
  }, [pathname]);

  useEffect(() => {
    setSelectedRecentDocId(activeDocumentId ?? null);
  }, [activeDocumentId]);

  useEffect(() => {
    const onSelectDoc = (event: Event) => {
      const custom = event as CustomEvent<{ documentId?: string }>;
      if (custom.detail?.documentId) {
        setSelectedRecentDocId(custom.detail.documentId);
      }
    };
    const onDocsUpdated = () => {
      void listDocuments({}, { bypassCache: true })
        .then((res) => setRecentDocs(res.documents))
        .catch(() => undefined);
    };
    window.addEventListener("virallens:select-document", onSelectDoc);
    window.addEventListener("virallens:documents-updated", onDocsUpdated);
    return () => {
      window.removeEventListener("virallens:select-document", onSelectDoc);
      window.removeEventListener("virallens:documents-updated", onDocsUpdated);
    };
  }, []);

  useEffect(() => {
    if (initialDocuments) {
      setRecentDocs(initialDocuments);
      seedDocumentsCache(initialDocuments);
      return;
    }
    const cached = getCachedDocumentsList();
    if (cached) {
      setRecentDocs(cached);
    }
    let cancelled = false;
    void listDocuments()
      .then((res) => {
        if (!cancelled) {
          setRecentDocs(res.documents);
        }
      })
      .catch(() => {
        // Non-blocking recent list fetch
      });
    return () => {
      cancelled = true;
    };
  }, [initialDocuments, pathname]);

  useEffect(() => {
    if (!openMenuDocId) return;
    const handleOutside = () => setOpenMenuDocId(null);
    window.addEventListener("click", handleOutside);
    return () => window.removeEventListener("click", handleOutside);
  }, [openMenuDocId]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut({ redirectUrl: "/" });
    } catch {
      router.replace("/");
    } finally {
      setSigningOut(false);
    }
  }

  async function handleDeleteRecentDoc(docId: string) {
    setDeletingDocId(docId);
    try {
      await deleteDocument(docId);
      setRecentDocs((prev) => prev.filter((d) => d.id !== docId));
      setSelectedRecentDocId((prev) => (prev === docId ? null : prev));
      setOpenMenuDocId(null);
      setMobileOpen(false);
      window.dispatchEvent(
        new CustomEvent("virallens:documents-updated", { detail: { deletedId: docId } })
      );
      if (pathname !== "/dashboard") {
        setNavigatingTarget("/dashboard");
        router.push("/dashboard");
      }
      router.refresh();
    } catch {
      // Keep list unchanged on error
    } finally {
      setDeletingDocId(null);
    }
  }

  async function handleDownloadRecentDoc(doc: DocumentListItem) {
    setOpenMenuDocId(null);
    try {
      const token = await getAuthToken();
      const res = await fetch(
        getDocumentDownloadEndpoint(doc.id, doc.activeVersionId ?? undefined),
        {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }
      );
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.originalFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // Non-fatal
    }
  }

  const initials = (user.name || user.email || "U").slice(0, 1).toUpperCase();
  const visibleRecentDocs = recentDocs.slice(0, 8);

  const renderNavLinks = (isMobile = false) => (
    <nav aria-label={isMobile ? "Mobile navigation" : "Primary navigation"} className="space-y-1">
      {NAV_ITEMS.map((item) => {
        const active =
          item.href === "/dashboard"
            ? pathname === "/dashboard"
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            prefetch
            onClick={() => {
              if (pathname !== item.href && !pathname.startsWith(`${item.href}/`)) {
                setNavigatingTarget(item.href);
              }
              if (isMobile) setMobileOpen(false);
            }}
            data-testid={`${isMobile ? "mobile" : "desktop"}-nav-${item.key}`}
            title={sidebarCollapsed && !isMobile ? item.label : undefined}
            className={`group relative flex items-center gap-2.5 overflow-hidden rounded-xl px-3 py-2.5 text-[13px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
              active
                ? "border border-[#E2E4F5] bg-gradient-to-r from-[#EEF0FF] via-[#F6F5FF] to-white font-semibold text-[#4312EE] shadow-[0_6px_18px_rgba(93,91,255,0.12)]"
                : "font-medium text-ink-secondary hover:bg-surface-secondary hover:text-ink-primary"
            } ${sidebarCollapsed && !isMobile ? "justify-center px-2" : ""}`}
          >
            {active ? (
              <span
                className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-gradient-to-b from-[#4F46E5] to-[#7C3AED]"
                aria-hidden="true"
              />
            ) : null}
            <Icon
              className={`h-4 w-4 shrink-0 ${
                active ? "text-[#4312EE]" : "text-ink-secondary group-hover:text-ink-primary"
              }`}
              aria-hidden="true"
            />
            {!sidebarCollapsed || isMobile ? <span>{item.label}</span> : null}
          </Link>
        );
      })}
    </nav>
  );

  const renderRecentList = (isMobile = false) => {
    if (sidebarCollapsed && !isMobile) return null;
    return (
      <div className="mt-5 flex min-h-0 flex-1 flex-col border-t border-line-subtle pt-4">
        <div className="mb-2 flex items-center justify-between px-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary/80">
            Recent
          </span>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1 rounded-lg border border-[#E7E4FF] bg-[#F5F3FF] px-2 py-0.5 text-[11px] font-semibold text-[#5B45F5] transition-colors hover:bg-[#ECE9FE]"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>Upload</span>
          </Link>
        </div>

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
          {visibleRecentDocs.length === 0 ? (
            <p className="px-2 py-3 text-xs text-ink-secondary/80">No uploaded files yet.</p>
          ) : (
            visibleRecentDocs.map((doc) => {
              const isSelected =
                (selectedRecentDocId ?? activeDocumentId) === doc.id &&
                pathname.startsWith("/workspace");
              const isMenuOpen = openMenuDocId === doc.id;
              return (
                <div key={doc.id} className="group relative">
                  <Link
                    href={`/workspace?documentId=${encodeURIComponent(doc.id)}`}
                    prefetch
                    onMouseEnter={() => {
                      prefetchDocumentPreview(doc.id);
                      if (doc.latestVersion.detectedFormat === "pdf") {
                        prefetchPdfBinary(doc.id, doc.activeVersionId ?? doc.latestVersion.id);
                      }
                    }}
                    onFocus={() => {
                      prefetchDocumentPreview(doc.id);
                      if (doc.latestVersion.detectedFormat === "pdf") {
                        prefetchPdfBinary(doc.id, doc.activeVersionId ?? doc.latestVersion.id);
                      }
                    }}
                    onClick={(e) => {
                      if (pathname.startsWith("/workspace")) {
                        e.preventDefault();
                        setSelectedRecentDocId(doc.id);
                        setOpenMenuDocId(null);
                        setMobileOpen(false);
                        window.history.replaceState(
                          null,
                          "",
                          `/workspace?documentId=${encodeURIComponent(doc.id)}`
                        );
                        window.dispatchEvent(
                          new CustomEvent("virallens:select-document", {
                            detail: { documentId: doc.id },
                          })
                        );
                      } else {
                        setSelectedRecentDocId(doc.id);
                        setNavigatingTarget("/workspace");
                        if (isMobile) setMobileOpen(false);
                      }
                    }}
                    className={`flex items-start gap-2.5 rounded-xl px-2.5 py-2 pr-8 text-left transition-colors ${
                      isSelected
                        ? "bg-brand-tint/80 text-ink-primary ring-1 ring-brand-primary/20"
                        : "text-ink-primary hover:bg-surface-secondary"
                    }`}
                  >
                    <FileTypeBadge
                      formatCategory={doc.latestVersion.formatCategory}
                      detectedFormat={doc.latestVersion.detectedFormat}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium leading-tight text-ink-primary">
                        {doc.title}
                      </p>
                      <p className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-secondary">
                        <span>{formatBytes(doc.latestVersion.fileSizeBytes)}</span>
                        <span>{formatShortDate(doc.updatedAt)}</span>
                      </p>
                    </div>
                  </Link>

                  <button
                    type="button"
                    aria-label={`Actions for ${doc.title}`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setOpenMenuDocId((curr) => (curr === doc.id ? null : doc.id));
                    }}
                    className={`absolute right-1.5 top-2 rounded-md p-1 text-ink-secondary transition-opacity hover:bg-surface-secondary hover:text-ink-primary ${
                      isMenuOpen
                        ? "opacity-100 bg-surface-secondary"
                        : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    }`}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  {isMenuOpen ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-1 top-8 z-30 w-36 rounded-lg border border-line-subtle bg-surface-page p-1 shadow-lg animate-vl-fade-up"
                    >
                      <button
                        type="button"
                        onClick={() => void handleDownloadRecentDoc(doc)}
                        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-ink-primary hover:bg-surface-secondary"
                      >
                        <Download className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                        <span>Download</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingDocId === doc.id}
                        onClick={() => void handleDeleteRecentDoc(doc.id)}
                        data-testid={`sidebar-delete-doc-${doc.id}`}
                        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-status-error hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{deletingDocId === doc.id ? "Deleting..." : "Delete"}</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className={
        resolvedFullBleed
          ? "flex h-[100dvh] flex-col overflow-hidden bg-surface-shell text-ink-primary lg:flex-row"
          : "min-h-screen bg-surface-shell text-ink-primary lg:flex"
      }
    >
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-line-subtle bg-surface-page transition-all duration-200 lg:flex ${
          sidebarCollapsed ? "w-[72px]" : "w-[252px]"
        }`}
      >
        <div
          className={`flex h-14 items-center border-b border-line-subtle ${
            sidebarCollapsed ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <Link href="/dashboard" className="focus-visible:outline-none">
            <ViralLensLogo compact={sidebarCollapsed} />
          </Link>
          {!sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              className="rounded-lg p-1.5 text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink-primary"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col p-3">
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              className="mb-3 flex w-full items-center justify-center rounded-xl p-2 text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink-primary"
            >
              <PanelLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}

          {renderNavLinks(false)}
          {renderRecentList(false)}
        </div>

        {/* User Footer */}
        <div className="border-t border-line-subtle p-3">
          {!sidebarCollapsed ? (
            <div className="flex items-center gap-2.5 rounded-2xl border border-[#EAEDF6] bg-[#FAFBFD] px-2.5 py-2.5 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#4312EE] text-xs font-semibold text-white shadow-xs">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold tracking-tight text-ink-primary">
                  {user.name}
                </p>
                <p className="truncate text-[11px] text-ink-secondary">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                data-testid="sign-out-btn"
                title="Sign out"
                aria-label="Sign out"
                className="rounded-lg p-1.5 text-ink-secondary transition-colors hover:bg-white hover:text-ink-primary disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              data-testid="sign-out-btn"
              title="Sign out"
              aria-label="Sign out"
              className="flex w-full items-center justify-center rounded-xl border border-line-subtle py-2 text-ink-secondary hover:bg-surface-secondary hover:text-ink-primary"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-line-subtle bg-surface-page px-4 lg:hidden">
        <Link href="/dashboard">
          <ViralLensLogo />
        </Link>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
          data-testid="mobile-menu-open"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line-subtle bg-surface-page text-ink-primary hover:bg-surface-secondary"
        >
          {mobileOpen ? (
            <X className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Menu className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </header>

      {/* Mobile Slide-down Drawer */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-ink-primary/25 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 flex w-72 max-w-[82vw] flex-col border-r border-line-subtle bg-surface-page p-3 shadow-lg">
            <div className="mb-3 flex items-center justify-between px-1">
              <ViralLensLogo />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="rounded-lg p-1.5 text-ink-secondary hover:bg-surface-secondary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {renderNavLinks(true)}
            {renderRecentList(true)}
            <div className="mt-auto border-t border-line-subtle pt-3">
              <div className="mb-2 flex items-center gap-2.5 px-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-primary text-xs font-semibold text-white">
                  {initials}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-ink-primary">{user.name}</p>
                  <p className="truncate text-[11px] text-ink-secondary">{user.email}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-line-subtle bg-surface-page px-3 py-2 text-xs font-medium text-ink-primary hover:bg-surface-secondary"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{signingOut ? "Signing out..." : "Sign out"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Content */}
      <PortalProvider value={{ user, documents: recentDocs }}>
        <main
          className={
            resolvedFullBleed
              ? "relative min-h-0 min-w-0 flex-1 overflow-hidden bg-surface-shell"
              : resolvedAmbient
                ? "relative min-w-0 flex-1 vl-dashboard-ambient px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
                : "relative min-w-0 flex-1 bg-surface-shell px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
          }
        >
          {navigatingTarget ? (
            <>
              <div
                className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-transparent"
                aria-hidden="true"
              >
                <div className="h-full w-1/2 vl-route-progress-bar" />
              </div>
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/75 backdrop-blur-sm">
                <RouteTransitionLoader
                  label={
                    navigatingTarget === "/workspace"
                      ? "Opening Chat Workspace..."
                      : navigatingTarget === "/settings"
                        ? "Opening Settings..."
                        : "Opening Home..."
                  }
                />
              </div>
            </>
          ) : null}
          <div className={resolvedFullBleed ? "h-full min-h-0 w-full" : "mx-auto max-w-5xl"}>
            {children}
          </div>
        </main>
      </PortalProvider>
    </div>
  );
}
