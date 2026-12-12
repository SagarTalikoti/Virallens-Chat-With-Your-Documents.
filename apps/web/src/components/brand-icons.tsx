"use client";

import { useId } from "react";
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

const APERTURE_POINTS: ReadonlyArray<readonly [number, number]> = [
  [58, 22],
  [77, 46],
  [60, 76],
  [30, 71],
  [24, 41],
];

function extendRay(
  from: readonly [number, number],
  to: readonly [number, number],
  length: number
): readonly [number, number] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const mag = Math.hypot(dx, dy) || 1;
  return [to[0] + (dx / mag) * length, to[1] + (dy / mag) * length];
}

/**
 * Circular ViralLens shutter-aperture emblem with centered navy V and cyan star.
 */
export function ViralLensRoundMark({
  size = 32,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const clipId = `vl-ring-${uid}`;
  const ringGradId = `vl-ring-grad-${uid}`;
  const sparkleGradId = `vl-sparkle-grad-${uid}`;

  const polygonPoints = APERTURE_POINTS.map(([x, y]) => `${x},${y}`).join(" ");

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`shrink-0 select-none ${className}`}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="50" cy="50" r="46" />
        </clipPath>
        <linearGradient
          id={ringGradId}
          x1="12"
          y1="14"
          x2="88"
          y2="86"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#9B4DFF" />
          <stop offset="35%" stopColor="#5D2BF5" />
          <stop offset="68%" stopColor="#3B2EF6" />
          <stop offset="100%" stopColor="#06B6F4" />
        </linearGradient>
        <linearGradient
          id={sparkleGradId}
          x1="50"
          y1="26"
          x2="50"
          y2="52"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#00C6FF" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>

      <circle cx="50" cy="50" r="47" fill="#FFFFFF" />

      <g clipPath={`url(#${clipId})`}>
        <circle cx="50" cy="50" r="46" fill={`url(#${ringGradId})`} />
        <polygon points={polygonPoints} fill="#FFFFFF" />
        {APERTURE_POINTS.map((pt, idx) => {
          const prev =
            APERTURE_POINTS[(idx + APERTURE_POINTS.length - 1) % APERTURE_POINTS.length]!;
          const end = extendRay(prev, pt, 42);
          return (
            <line
              key={idx}
              x1={pt[0]}
              y1={pt[1]}
              x2={end[0]}
              y2={end[1]}
              stroke="#FFFFFF"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
          );
        })}
      </g>

      {/* Bright blue 4-point center sparkle */}
      <path
        d="M50 25.5 L53.1 36.4 L64 39.5 L53.1 42.6 L50 53.5 L46.9 42.6 L36 39.5 L46.9 36.4 Z"
        fill={`url(#${sparkleGradId})`}
      />

      {/* Deep navy geometric V with sculpted inner shoulder notches */}
      <path d="M29.5 47 H43 L50 61 L57 47 H70.5 L53.4 73.5 H46.6 L29.5 47 Z" fill="#0E0B4A" />
    </svg>
  );
}

/**
 * Two-tone ViralLens wordmark matching the brand specification.
 */
export function ViralLensWordmark({ className = "text-[16px]" }: { className?: string }) {
  return (
    <span className={`font-bold tracking-[-0.025em] leading-none ${className}`}>
      <span className="text-[#0E0B4A]">Viral</span>
      <span className="text-[#4312EE]">Lens</span>
    </span>
  );
}

/**
 * Full ViralLens logo: circular shutter-lens emblem + two-tone wordmark.
 */
export function ViralLensLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <ViralLensRoundMark size={32} className="drop-shadow-[0_2px_6px_rgba(67,18,238,0.18)]" />
      {!compact ? <ViralLensWordmark className="text-[17px]" /> : null}
    </span>
  );
}

/**
 * Circular ViralLens avatar used inside the chat workspace and welcome card.
 */
export function AssistantAvatar({ size = 26 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full shadow-[0_2px_8px_rgba(67,18,238,0.16)]">
      <ViralLensRoundMark size={size} />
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
