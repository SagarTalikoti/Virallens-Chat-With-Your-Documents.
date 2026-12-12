"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@clerk/nextjs";
import { setClerkTokenGetter } from "@/lib/api-client";

export function ClerkTokenBridge() {
  const { isLoaded, getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  useEffect(() => {
    if (!isLoaded) {
      return;
    }
    setClerkTokenGetter(() => getTokenRef.current());
    return () => {
      setClerkTokenGetter(null);
    };
  }, [isLoaded]);

  return null;
}
