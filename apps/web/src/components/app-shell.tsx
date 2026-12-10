"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOutButton, UserButton } from "@clerk/nextjs";
import type { AuthUser } from "@virallens/shared";
import {
  FileText,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Settings,
  X,
} from "lucide-react";

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: readonly NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/documents", label: "Documents", icon: FolderOpen },
  { href: "/workspace", label: "Chat Workspace", icon: MessageSquareText },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({
  user,
  fullBleed = false,
  children,
}: {
  user: AuthUser;
  fullBleed?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  function renderNavLinks(testIdPrefix: string) {
    return (
      <nav aria-label="Primary navigation" className="space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              data-testid={`${testIdPrefix}-nav-${item.href.slice(1)}`}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1 ${
                active
                  ? "bg-brand-tint font-medium text-brand-primary"
                  : "text-ink-secondary hover:bg-surface-page hover:text-ink-primary"
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${active ? "text-brand-primary" : "text-ink-secondary"}`}
                aria-hidden="true"
              />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-hidden bg-surface-page text-ink-primary lg:flex-row">
      {/* Desktop Sidebar Navigation */}
      <aside
        aria-label="Sidebar navigation"
        className="hidden w-60 shrink-0 flex-col justify-between border-r border-line-subtle bg-surface-secondary lg:flex"
      >
        <div className="p-4">
          <Link
            href="/dashboard"
            className="mb-6 flex items-center gap-2.5 rounded-md px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-primary text-white">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="text-base font-semibold tracking-tight text-ink-primary">
              ViralLens
            </span>
          </Link>

          {renderNavLinks("desktop")}
        </div>

        <div className="border-t border-line-subtle p-4">
          <div className="mb-3 flex items-center gap-2.5">
            <UserButton userProfileMode="navigation" userProfileUrl="/settings" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink-primary">{user.name}</p>
              <p className="truncate text-xs text-ink-secondary">{user.email}</p>
            </div>
          </div>
          <SignOutButton redirectUrl="/">
            <button
              type="button"
              data-testid="sign-out-btn"
              className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-line-subtle bg-surface-page px-3 py-1.5 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
            >
              <LogOut className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </SignOutButton>
        </div>
      </aside>

      {/* Mobile Header + Slide-over Navigation Drawer */}
      <header className="flex items-center justify-between border-b border-line-subtle bg-surface-page px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-drawer"
            data-testid="mobile-menu-open"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line-subtle bg-surface-page text-ink-primary hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>

          <Link href="/dashboard" className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-primary text-white">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-ink-primary">ViralLens</span>
          </Link>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-ink-secondary sm:inline">{user.email}</span>
          <UserButton userProfileMode="navigation" userProfileUrl="/settings" />
        </div>
      </header>

      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Close navigation overlay"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/35"
          />
          <div
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            className="relative z-10 flex w-64 max-w-[85vw] flex-col justify-between border-r border-line-subtle bg-surface-secondary p-4 shadow-lg"
          >
            <div>
              <div className="mb-6 flex items-center justify-between">
                <Link href="/dashboard" className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-primary text-white">
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                  <span className="text-sm font-semibold text-ink-primary">ViralLens</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  data-testid="mobile-menu-close"
                  className="rounded-md p-1.5 text-ink-secondary hover:bg-surface-page hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              {renderNavLinks("mobile")}
            </div>

            <div className="border-t border-line-subtle pt-4">
              <p className="truncate text-sm font-medium text-ink-primary">{user.name}</p>
              <p className="mb-3 truncate text-xs text-ink-secondary">{user.email}</p>
              <SignOutButton redirectUrl="/">
                <button
                  type="button"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-line-subtle bg-surface-page px-3 py-1.5 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
                >
                  <LogOut className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </SignOutButton>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Content Area */}
      <main
        className={
          fullBleed
            ? "flex min-h-0 min-w-0 flex-1 flex-col"
            : "min-w-0 flex-1 bg-surface-page px-4 py-6 sm:px-8 sm:py-8"
        }
      >
        {fullBleed ? children : <div className="mx-auto max-w-5xl">{children}</div>}
      </main>
    </div>
  );
}
