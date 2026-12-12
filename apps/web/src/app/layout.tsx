import localFont from "next/font/local";
import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ClerkTokenBridge } from "@/components/clerk-token-bridge";
import { SmoothScrollProvider } from "@/components/smooth-scroll-provider";
import { getPublicApiUrl, validateClerkVercelEnv } from "@/lib/env";
import "./globals.css";

const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-inter",
  display: "swap",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "ViralLens — Document Workspace",
  description:
    "Upload documents, ask questions in natural language, and verify answers directly against source pages.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  validateClerkVercelEnv();
  getPublicApiUrl();
  return (
    <ClerkProvider
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/dashboard"
      signUpFallbackRedirectUrl="/dashboard"
      afterSignOutUrl="/"
    >
      <html lang="en" className={inter.variable}>
        <body className="min-h-screen bg-surface-page font-sans text-ink-primary antialiased">
          <ClerkTokenBridge />
          <SmoothScrollProvider>{children}</SmoothScrollProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
