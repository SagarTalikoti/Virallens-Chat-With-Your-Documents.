"use client";

import { useEffect } from "react";
import { useAuth } from "@clerk/nextjs";
import { setClerkTokenGetter } from "@/lib/api-client";

export function ClerkTokenBridge() {
  const { isLoaded, getToken } = useAuth();

  useEffect(() => {
    if (!isLoaded) {
      setClerkTokenGetter(null);
      return;
    }
    setClerkTokenGetter(() => getToken());
    return () => setClerkTokenGetter(null);
  }, [isLoaded, getToken]);

  return null;
}
