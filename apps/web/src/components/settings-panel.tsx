"use client";

import { Suspense, useState } from "react";
import { UserProfile, useClerk } from "@clerk/nextjs";
import type { AuthUser } from "@virallens/shared";
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2, Trash2 } from "lucide-react";
import { usePortalContext } from "@/components/portal-context";
import { ApiRequestError, deleteAccount } from "@/lib/api-client";

export function SettingsPanel({ user }: { user?: AuthUser }) {
  const portalCtx = usePortalContext();
  const activeUser = user ?? portalCtx?.user;
  const clerk = useClerk();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!activeUser) return null;

  async function handleDeleteAccount() {
    setError(null);
    setDeleting(true);
    try {
      await deleteAccount();
      if (clerk.loaded) {
        await Promise.race([
          clerk.signOut({ redirectUrl: "/" }).catch(() => undefined),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
      window.location.assign("/");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Failed to delete account.");
      setDeleting(false);
    }
  }

  const initials = (activeUser.name || activeUser.email || "U").slice(0, 1).toUpperCase();

  return (
    <div className="space-y-6 animate-vl-fade-up">
      <header className="flex flex-col gap-4 rounded-2xl border border-line-subtle bg-surface-page p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-vl-gradient text-base font-bold text-white shadow-[0_6px_18px_rgba(99,91,255,0.24)]">
            {initials}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1
                className="truncate text-lg font-bold tracking-tight text-ink-primary"
                data-testid="settings-user-name"
              >
                {activeUser.name}
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-status-success">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                <span>Verified</span>
              </span>
            </div>
            <p className="truncate text-xs text-ink-secondary" data-testid="settings-user-email">
              {activeUser.email}
            </p>
          </div>
        </div>

        <p className="text-xs text-ink-secondary tabular-nums">
          Joined{" "}
          {new Date(activeUser.createdAt).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </p>
      </header>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-status-error"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Account & Security Management */}
      <section aria-label="Account profile and security" className="overflow-x-auto">
        <Suspense
          fallback={
            <div className="h-96 w-full animate-pulse rounded-2xl border border-line-subtle bg-surface-secondary" />
          }
        >
          <UserProfile
            path="/settings"
            routing="path"
            appearance={{
              elements: {
                rootBox: "w-full",
                cardBox:
                  "w-full shadow-[0_8px_30px_rgba(15,23,42,0.04)] border border-slate-200/80 rounded-2xl",
              },
            }}
          />
        </Suspense>
      </section>

      {/* Data Retention & Account Deletion */}
      <section
        aria-labelledby="privacy-heading"
        className="rounded-lg border border-line-subtle bg-surface-page p-6"
      >
        <div className="flex items-center gap-2">
          <Trash2 className="h-4 w-4 text-status-error" aria-hidden="true" />
          <h2 id="privacy-heading" className="text-sm font-semibold text-ink-primary">
            Account &amp; Data Deletion
          </h2>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
          Permanently remove your account along with all uploaded documents, versions, indexes,
          conversations, and stored files.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            data-testid="delete-account-open-btn"
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-surface-page px-3.5 py-2 text-xs font-medium text-status-error transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error focus-visible:ring-offset-2"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete account and all data</span>
          </button>
        </div>

        {confirmOpen ? (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-account-dialog-title"
            className="mt-4 rounded-md border border-red-200 bg-red-50 p-4"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-status-error"
                aria-hidden="true"
              />
              <div className="space-y-3">
                <div>
                  <h3
                    id="delete-account-dialog-title"
                    className="text-sm font-semibold text-status-error"
                  >
                    Permanently delete your account?
                  </h3>
                  <p className="mt-1 text-xs text-ink-secondary">
                    This action cannot be undone. All documents, embeddings, chat history, and
                    stored files will be permanently erased.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDeleteAccount()}
                    data-testid="confirm-delete-account-btn"
                    className="inline-flex items-center gap-1.5 rounded-md bg-status-error px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    {deleting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Deleting account...</span>
                      </>
                    ) : (
                      <span>Yes, delete my account</span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmOpen(false)}
                    className="rounded-md border border-line-subtle bg-surface-page px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-secondary"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
