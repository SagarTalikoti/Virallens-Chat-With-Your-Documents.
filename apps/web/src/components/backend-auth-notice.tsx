"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useClerk } from "@clerk/nextjs";
import { AlertTriangle, LogOut, RotateCcw } from "lucide-react";

/**
 * Shown when Clerk confirms the user has an active session in Next.js,
 * but the Express backend rejects the JWT (e.g., mismatched Dev vs Prod Clerk keys
 * or disallowed origin). Prevents an infinite /dashboard <-> /sign-in redirect loop.
 */
export function BackendAuthNotice({ detail }: { detail?: string }) {
  const router = useRouter();
  const clerk = useClerk();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      if (clerk.loaded) {
        await clerk.signOut({ redirectUrl: "/sign-in" });
      } else {
        window.location.assign("/sign-in");
      }
    } catch {
      window.location.assign("/sign-in");
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-page px-6">
      <div className="w-full max-w-md rounded-lg border border-line-subtle bg-surface-page p-6">
        <div className="flex items-center gap-2.5 text-status-error">
          <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
          <h1 className="text-base font-semibold text-ink-primary">
            Unable to verify backend session
          </h1>
        </div>
        <p className="mt-2 text-sm text-ink-secondary">
          {detail ??
            "Your Clerk session is active, but the ViralLens backend rejected the session token. Verify that frontend and backend use the same Clerk keys and restart stale API containers."}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => router.refresh()}
            className="inline-flex items-center gap-2 rounded-md bg-brand-primary px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Retry verification</span>
          </button>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-2 rounded-md border border-line-subtle bg-surface-page px-3.5 py-2 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-60"
          >
            <LogOut className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
            <span>{signingOut ? "Signing out..." : "Sign out"}</span>
          </button>
        </div>
      </div>
    </main>
  );
}
