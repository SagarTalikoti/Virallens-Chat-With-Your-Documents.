"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AuthUser } from "@virallens/shared";
import { AlertCircle, KeyRound, Loader2, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { LogoutButton } from "@/components/logout-button";
import { ApiRequestError, logoutAllSessions } from "@/lib/api-client";

export function SettingsPanel({ user }: { user: AuthUser }) {
  const router = useRouter();
  const [revokingAll, setRevokingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogoutAll() {
    setError(null);
    setRevokingAll(true);
    try {
      await logoutAllSessions();
      router.push("/login");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiRequestError ? err.message : "Failed to sign out of all sessions."
      );
      setRevokingAll(false);
    }
  }

  return (
    <div className="space-y-8">
      <header className="border-b border-line-subtle pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">
          Settings &amp; Privacy
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Inspect your account profile, manage active HTTP-only cookie sessions, and review document
          deletion guarantees.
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

      {/* Account Information */}
      <section
        aria-labelledby="profile-summary-heading"
        className="rounded-lg border border-line-subtle bg-surface-page p-6"
      >
        <h2 id="profile-summary-heading" className="text-sm font-semibold text-ink-primary">
          Account profile
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-ink-secondary">Full name</dt>
            <dd className="mt-1 font-medium text-ink-primary" data-testid="settings-user-name">
              {user.name}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-secondary">Email address</dt>
            <dd className="mt-1 font-medium text-ink-primary" data-testid="settings-user-email">
              {user.email}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-secondary">Account ID</dt>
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

      {/* Session & Security Controls */}
      <section
        aria-labelledby="security-heading"
        className="rounded-lg border border-line-subtle bg-surface-page p-6"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-status-success" aria-hidden="true" />
          <h2 id="security-heading" className="text-sm font-semibold text-ink-primary">
            Session security &amp; tenant isolation
          </h2>
        </div>

        <ul className="mt-3 space-y-1.5 text-xs text-ink-secondary">
          <li className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            <span>
              Sessions use opaque random tokens hashed with SHA-256 in PostgreSQL and stored
              strictly in HttpOnly, SameSite=Lax cookies (never localStorage or sessionStorage).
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

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <LogoutButton />

          <button
            type="button"
            disabled={revokingAll}
            onClick={() => void handleLogoutAll()}
            data-testid="logout-all-btn"
            className="inline-flex items-center gap-2 rounded-md border border-red-200 bg-surface-page px-3 py-1.5 text-sm font-medium text-status-error transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {revokingAll ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Revoking all sessions...</span>
              </>
            ) : (
              <>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Sign out all devices</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Data Retention & Document Deletion Policy */}
      <section
        aria-labelledby="privacy-heading"
        className="rounded-lg border border-line-subtle bg-surface-page p-6"
      >
        <div className="flex items-center gap-2">
          <Trash2 className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
          <h2 id="privacy-heading" className="text-sm font-semibold text-ink-primary">
            Document deletion &amp; retention policy
          </h2>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Deleting a document immediately blocks retrieval and runs a durable cleanup job that
          removes all private S3/MinIO object versions, extracted units, vector embeddings,
          full-text indexes, and associated records. Full account deletion is intentionally omitted
          from this build until an authenticated self-service account-purge endpoint is added.
        </p>

        <div className="mt-4">
          <Link
            href="/documents"
            className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-surface-secondary px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-page focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <span>Manage documents &amp; cleanup queue</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
