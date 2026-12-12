"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import { getPublicApiUrl } from "@/lib/env";

const MAX_AUTO_POLLS = 24;
const POLL_INTERVAL_MS = 3_000;

export function BackendWakeNotice({ detail: _detail }: { detail?: string }) {
  const router = useRouter();
  const [attempts, setAttempts] = useState(0);
  const [timedOut, setTimedOut] = useState(false);

  const probeHealth = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch(`${getPublicApiUrl()}/health/ready`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        router.refresh();
        return true;
      }
    } catch {
      // Backend is still waking up
    }
    return false;
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let count = 0;

    const schedule = () => {
      if (cancelled || count >= MAX_AUTO_POLLS) {
        if (!cancelled && count >= MAX_AUTO_POLLS) {
          setTimedOut(true);
        }
        return;
      }

      timer = setTimeout(() => {
        void (async () => {
          count += 1;
          if (!cancelled) {
            setAttempts(count);
          }
          const ok = await probeHealth();
          if (!ok && !cancelled) {
            schedule();
          }
        })();
      }, POLL_INTERVAL_MS);
    };

    void (async () => {
      const ok = await probeHealth();
      if (!ok && !cancelled) {
        schedule();
      }
    })();

    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [probeHealth]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-page px-6">
      <div className="w-full max-w-md rounded-lg border border-line-subtle bg-surface-page p-6">
        <div className="flex items-center gap-2.5">
          {timedOut ? (
            <AlertTriangle className="h-5 w-5 text-status-warning" aria-hidden="true" />
          ) : (
            <Loader2 className="h-5 w-5 animate-spin text-brand-primary" aria-hidden="true" />
          )}
          <h1 className="text-base font-semibold text-ink-primary">
            {timedOut ? "Taking longer than expected" : "Starting your workspace"}
          </h1>
        </div>
        <p className="mt-2 text-sm text-ink-secondary">
          {timedOut
            ? "We could not connect right now. Click Retry now to try again."
            : "Please wait a moment while your workspace finishes starting up."}
        </p>
        {!timedOut && attempts > 0 && (
          <p className="mt-2 text-xs text-ink-secondary" aria-live="polite">
            Connecting...
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            setTimedOut(false);
            setAttempts(0);
            void probeHealth();
          }}
          className="mt-4 inline-flex items-center gap-2 rounded-md bg-brand-primary px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>Retry now</span>
        </button>
      </div>
    </main>
  );
}
