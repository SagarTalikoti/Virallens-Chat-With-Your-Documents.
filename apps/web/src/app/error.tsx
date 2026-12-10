"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-page px-6">
      <div className="w-full max-w-md rounded-lg border border-line-subtle bg-surface-page p-6">
        <div className="flex items-center gap-2.5 text-status-error">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          <h1 className="text-base font-semibold text-ink-primary">Something went wrong</h1>
        </div>
        <p className="mt-2 text-sm text-ink-secondary">
          {error.message || "An unexpected error occurred while rendering this view."}
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-4 inline-flex items-center gap-2 rounded-md bg-brand-primary px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
      </div>
    </main>
  );
}
