"use client";

import { RouteErrorCard } from "@/components/route-error-card";

export default function DocumentsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorCard
      title="Unable to load document library"
      message={error.message || "Please verify your connection and try again."}
      onReset={reset}
    />
  );
}
