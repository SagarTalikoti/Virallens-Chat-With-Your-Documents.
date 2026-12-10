"use client";

import Link from "next/link";

export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-page p-6">
      <div className="max-w-md rounded-lg border border-line-subtle bg-surface-page p-6 text-center">
        <h2 className="text-base font-semibold text-ink-primary">Unable to load workspace</h2>
        <p className="mt-2 text-xs text-ink-secondary">{error.message}</p>
        <div className="mt-4 flex justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="rounded-md bg-brand-primary px-3.5 py-2 text-xs font-medium text-white hover:bg-brand-hover"
          >
            Try again
          </button>
          <Link
            href="/dashboard"
            className="rounded-md border border-line-subtle px-3.5 py-2 text-xs font-medium text-ink-primary hover:bg-surface-secondary"
          >
            Back to Library
          </Link>
        </div>
      </div>
    </div>
  );
}
