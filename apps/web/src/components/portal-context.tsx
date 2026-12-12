"use client";

import type { AuthUser, DocumentListItem } from "@virallens/shared";
import { createContext, useContext } from "react";

interface PortalContextValue {
  user: AuthUser;
  documents: DocumentListItem[];
}

const PortalContext = createContext<PortalContextValue | null>(null);

export const PortalProvider = PortalContext.Provider;

export function usePortalContext(): PortalContextValue | null {
  return useContext(PortalContext);
}
