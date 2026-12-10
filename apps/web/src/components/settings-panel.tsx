"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { UserProfile, useClerk } from "@clerk/nextjs";
import type { AuthUser } from "@virallens/shared";
import { AlertCircle, AlertTriangle, KeyRound, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { ApiRequestError, deleteAccount } from "@/lib/api-client";

export function SettingsPanel({ user }: { user: AuthUser }) {
  const clerk = useClerk();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDeleteAccount() {
    setError(null);
    setDeleting(true);
    try {
      await deleteAccount();
      if (clerk.loaded) {
        await clerk.signOut({ redirectUrl: "/" });
      } else {
        window.location.assign("/");
      }
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Failed to delete account.");
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-8">
      <header className="border-b border-line-subtle pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">
          Settings &amp; Account
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Manage your Clerk profile, connected sign-in methods, security controls, and ViralLens
          data retention.
        </p>
      </header>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-status-error"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Account Ownership Summary */}
      <section
        aria-labelledby="profile-summary-heading"
        className="rounded-lg border border-line-subtle bg-surface-page p-6"
      >
        <h2 id="profile-summary-heading" className="text-sm font-semibold text-ink-primary">
          Workspace identity
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-ink-secondary">Display name</dt>
            <dd className="mt-1 font-medium text-ink-primary" data-testid="settings-user-name">
              {user.name}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-secondary">Primary email</dt>
            <dd className="mt-1 font-medium text-ink-primary" data-testid="settings-user-email">
              {user.email}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-secondary">Clerk User ID</dt>
            <dd className="mt-1 font-mono text-xs text-ink-secondary">{user.id}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-secondary">Member since</dt>
            <dd className="mt-1 text-ink-primary tabular-nums">
              {new Date(user.createdAt).toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </dd>
          </div>
        </dl>
      </section>

      {/* Prebuilt Clerk User Profile Component */}
      <section aria-labelledby="clerk-profile-heading" className="space-y-3">
        <h2 id="clerk-profile-heading" className="text-sm font-semibold text-ink-primary">
          Authentication &amp; connected accounts
        </h2>
        <div className="overflow-x-auto">
          <Suspense
            fallback={
              <div className="h-96 w-full animate-pulse rounded-lg border border-line-subtle bg-surface-secondary" />
            }
          >
            <UserProfile
              path="/settings"
              routing="path"
              appearance={{
                elements: {
                  rootBox: "w-full",
                  cardBox: "w-full shadow-none border border-slate-200 rounded-lg",
                },
              }}
            />
          </Suspense>
        </div>
      </section>

      {/* Session & Security Controls */}
      <section
        aria-labelledby="security-heading"
        className="rounded-lg border border-line-subtle bg-surface-page p-6"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-status-success" aria-hidden="true" />
          <h2 id="security-heading" className="text-sm font-semibold text-ink-primary">
            Security &amp; isolation architecture
          </h2>
        </div>

        <ul className="mt-3 space-y-1.5 text-xs text-ink-secondary">
          <li className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            <span>
              Every API request verifies a short-lived Clerk session JWT server-side on Express;
              user IDs are derived solely from the verified Clerk session.
            </span>
          </li>
          <li className="flex items-center gap-2">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            <span>
              Tenant isolation enforces authenticated ownership on every document, version, chunk,
              conversation, citation, and private storage object.
            </span>
          </li>
        </ul>
      </section>

      {/* Data Retention & Account Deletion */}
      <section
        aria-labelledby="privacy-heading"
        className="rounded-lg border border-line-subtle bg-surface-page p-6"
      >
        <div className="flex items-center gap-2">
          <Trash2 className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
          <h2 id="privacy-heading" className="text-sm font-semibold text-ink-primary">
            Document cleanup &amp; account deletion
          </h2>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Deleting your account immediately revokes access and permanently removes your Clerk
          account along with all uploaded documents, versions, extracted units, vector embeddings,
          full-text indexes, conversations, citations, and private object-storage files.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link
            href="/documents"
            className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-secondary px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-page focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <span>Manage documents &amp; cleanup queue</span>
          </Link>

          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            data-testid="delete-account-open-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-surface-page px-3 py-1.5 text-xs font-medium text-status-error transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error focus-visible:ring-offset-2"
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
