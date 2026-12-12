"use client";

import type { FormatCategory } from "@virallens/shared";
import {
  Code2,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Mail,
  Presentation,
} from "lucide-react";

/**
 * Crisp geometric ViralLens monogram without generic sparkle or AI icons.
 */
export function ViralLensLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-vl-gradient text-white shadow-[0_4px_12px_rgba(99,91,255,0.24)]"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none">
          <rect
            x="4"
            y="4"
            width="11"
            height="14"
            rx="2.5"
            stroke="currentColor"
            strokeWidth="1.9"
          />
          <path
            d="M11 8.5h8a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 20h-8"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            opacity="0.82"
          />
          <circle cx="9.5" cy="11" r="2" fill="currentColor" />
        </svg>
      </span>
      {!compact ? (
        <span className="text-[15px] font-bold tracking-tight text-ink-primary">ViralLens</span>
      ) : null}
    </span>
  );
}

/**
 * Minimal geometric source-response mark inside workspace messages.
 */
export function AssistantAvatar() {
  return (
    <span
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-primary text-white shadow-xs"
      aria-hidden="true"
    >
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none">
        <rect x="4" y="4" width="7" height="12" rx="1.6" fill="currentColor" opacity="0.95" />
        <rect x="12.5" y="7" width="3.5" height="9" rx="1.2" fill="currentColor" opacity="0.65" />
      </svg>
    </span>
  );
}

export function FileTypeBadge({
  formatCategory,
  detectedFormat,
  size = "sm",
}: {
  formatCategory?: FormatCategory;
  detectedFormat?: string;
  size?: "sm" | "md";
}) {
  const fmt = (detectedFormat ?? "").toLowerCase();
  const dim = size === "md" ? "h-8 w-8 rounded-lg" : "h-6 w-6 rounded-md";
  const iconDim = size === "md" ? "h-4 w-4" : "h-3.5 w-3.5";

  if (fmt === "pdf") {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center bg-rose-50 text-rose-500 ring-1 ring-rose-100 ${dim}`}
      >
        <FileText className={iconDim} aria-hidden="true" />
      </span>
    );
  }
  if (formatCategory === "spreadsheet" || ["xlsx", "xls", "csv", "ods"].includes(fmt)) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100 ${dim}`}
      >
        <FileSpreadsheet className={iconDim} aria-hidden="true" />
      </span>
    );
  }
  if (formatCategory === "presentation" || ["pptx", "ppt", "odp"].includes(fmt)) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center bg-amber-50 text-amber-600 ring-1 ring-amber-100 ${dim}`}
      >
        <Presentation className={iconDim} aria-hidden="true" />
      </span>
    );
  }
  if (formatCategory === "image" || ["png", "jpg", "jpeg", "tiff", "webp"].includes(fmt)) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center bg-sky-50 text-sky-600 ring-1 ring-sky-100 ${dim}`}
      >
        <ImageIcon className={iconDim} aria-hidden="true" />
      </span>
    );
  }
  if (formatCategory === "email" || ["eml", "msg"].includes(fmt)) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 ${dim}`}
      >
        <Mail className={iconDim} aria-hidden="true" />
      </span>
    );
  }
  if (formatCategory === "code") {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center bg-violet-50 text-violet-600 ring-1 ring-violet-100 ${dim}`}
      >
        <Code2 className={iconDim} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-blue-50 text-blue-600 ring-1 ring-blue-100 ${dim}`}
    >
      <FileCode2 className={iconDim} aria-hidden="true" />
    </span>
  );
}
