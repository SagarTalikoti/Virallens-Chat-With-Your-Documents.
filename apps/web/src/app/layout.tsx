import localFont from "next/font/local";
import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ClerkTokenBridge } from "@/components/clerk-token-bridge";
import { getPublicApiUrl, validateClerkVercelEnv } from "@/lib/env";
import "./globals.css";

const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-inter",
  display: "swap",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "ViralLens — Document Intelligence",
  description:
    "Upload documents, ask natural-language questions, and verify every answer with source citations.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  validateClerkVercelEnv();
  getPublicApiUrl();
  return (
    <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up">
      <html lang="en" className={inter.variable}>
        <body className="min-h-screen bg-surface-page font-sans text-ink-primary antialiased">
          <ClerkTokenBridge />
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
