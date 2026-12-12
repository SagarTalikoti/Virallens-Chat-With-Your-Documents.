"use client";

import { RouteErrorCard } from "@/components/route-error-card";

export default function SettingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorCard
      title="Unable to load settings"
      message={error.message || "Please verify your session and try again."}
      onReset={reset}
    />
  );
}
