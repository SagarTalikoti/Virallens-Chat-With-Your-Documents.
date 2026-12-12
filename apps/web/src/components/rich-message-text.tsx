"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { CitationReference } from "@virallens/shared";

/**
 * Strips bracketed citation/reference markers (e.g. `[1]`, `[1, 2]`, `[E1]`, `[]`)
 * from assistant prose outside inline code spans while preserving structured headings,
 * bullet lists, punctuation, and spacing.
 */
export function sanitizeCleanAnswerText(rawText: string): string {
  const cleanLine = (line: string): string => {
    // Keep inline `code` segments untouched
    const parts = line.split(/(`[^`\n]+`)/g);
    const cleaned = parts
      .map((part) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return part;
        }
        return part
          .replace(/\[\s*\]/g, "")
          .replace(/\[\s*(?:E?\d+(?:\s*,\s*E?\d+)*)\s*\]/gi, "")
          .replace(
            /\[\s*(?:Sources?|Citations?|Ref(?:erence)?s?|Pages?|p\.?)\s*[:#]?\s*[E\d,\s-]*\]/gi,
            ""
          )
          .replace(/\s+([.,;:!?])/g, "$1")
          .replace(/ {2,}/g, " ");
      })
      .join("");
    return cleaned.replace(/[ \t]+$/g, "");
  };

  return rawText
    .split(/\r?\n/)
    .map(cleanLine)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function renderInlineRichSegments(line: string, keyPrefix: string) {
  // Split out **bold** and `code` safely without HTML injection.
  const tokens = line.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-[#111827]">
          {tok.slice(2, -2)}
        </strong>
      );
    }

    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code
          key={`${keyPrefix}-${idx}`}
          className="rounded-md bg-surface-secondary px-1.5 py-0.5 font-mono text-[12px] text-[#4312EE]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }

    return <Fragment key={`${keyPrefix}-${idx}`}>{tok}</Fragment>;
  });
}

function useLiquidStreamText(
  fullText: string,
  shouldStream: boolean,
  onStreamProgress?: () => void
): { visibleText: string; streaming: boolean } {
  const [revealedChars, setRevealedChars] = useState<number>(() =>
    shouldStream ? 0 : fullText.length
  );
  const progressCbRef = useRef(onStreamProgress);
  progressCbRef.current = onStreamProgress;

  useEffect(() => {
    if (!shouldStream) {
      setRevealedChars(fullText.length);
      return;
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || fullText.length <= 24) {
      setRevealedChars(fullText.length);
      window.requestAnimationFrame(() => progressCbRef.current?.());
      return;
    }

    setRevealedChars(0);
    let rafId = 0;
    const total = fullText.length;
    const durationMs = Math.min(620, Math.max(240, Math.round(total * 0.9)));
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      // Smooth ease-out curve for crisp, liquid answer delivery
      const eased = 1 - Math.pow(1 - progress, 2.2);
      const targetChars = Math.min(total, Math.max(1, Math.round(total * eased)));
      // Advance cleanly on word boundaries while streaming
      if (targetChars < total) {
        const nextSpace = fullText.indexOf(" ", targetChars);
        setRevealedChars(nextSpace > 0 && nextSpace - targetChars < 16 ? nextSpace : targetChars);
        rafId = window.requestAnimationFrame(step);
      } else {
        setRevealedChars(total);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [fullText, shouldStream]);

  const visibleText = useMemo(
    () => (revealedChars >= fullText.length ? fullText : fullText.slice(0, revealedChars)),
    [fullText, revealedChars]
  );

  // Follow after React commits the updated text height to the DOM
  useEffect(() => {
    if (!shouldStream) return;
    progressCbRef.current?.();
  }, [visibleText, shouldStream]);

  return { visibleText, streaming: shouldStream && revealedChars < fullText.length };
}

/**
 * Renders clean, structured assistant answers safely in React with crisp dark headings,
 * bullet lists, bold labels, and smooth liquid streaming delivery without raw brackets.
 */
export function RichMessageContent({
  text,
  citations: _citations,
  onSelectCitation: _onSelectCitation,
  animate = false,
  onStreamProgress,
}: {
  text: string;
  citations?: readonly CitationReference[];
  onSelectCitation?: (cite: CitationReference) => void;
  animate?: boolean;
  onStreamProgress?: () => void;
}) {
  const cleanText = useMemo(() => sanitizeCleanAnswerText(text), [text]);
  const { visibleText, streaming } = useLiquidStreamText(cleanText, animate, onStreamProgress);

  const lines = visibleText.split(/\r?\n/);
  const blocks: Array<
    | { kind: "heading"; level: number; text: string }
    | { kind: "list"; items: string[] }
    | { kind: "paragraph"; text: string }
  > = [];

  let listBuf: string[] = [];
  let paraBuf: string[] = [];

  function flushPara() {
    if (paraBuf.length > 0) {
      blocks.push({ kind: "paragraph", text: paraBuf.join(" ") });
      paraBuf = [];
    }
  }

  function flushList() {
    if (listBuf.length > 0) {
      blocks.push({ kind: "list", items: listBuf });
      listBuf = [];
    }
  }

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      flushPara();
      flushList();
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushPara();
      flushList();
      blocks.push({
        kind: "heading",
        level: headingMatch[1]!.length,
        text: headingMatch[2]!,
      });
      continue;
    }

    const bulletMatch = /^(?:[-*]|\d+[.)])\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      flushPara();
      listBuf.push(bulletMatch[1]!);
      continue;
    }

    flushList();
    paraBuf.push(trimmed);
  }
  flushPara();
  flushList();

  return (
    <div
      className={`space-y-3 text-[13.5px] leading-[1.68] text-[#273043] ${
        animate ? "animate-vl-liquid-in" : ""
      }`}
    >
      {blocks.map((block, idx) => {
        if (block.kind === "heading") {
          return (
            <h4
              key={idx}
              className={`font-bold tracking-tight text-[#0E0B4A] ${
                block.level <= 2 ? "pt-1.5 first:pt-0 text-[15px]" : "pt-1 first:pt-0 text-[14px]"
              }`}
            >
              {renderInlineRichSegments(block.text, `h-${idx}`)}
            </h4>
          );
        }

        if (block.kind === "list") {
          return (
            <ul key={idx} className="space-y-1.5 pl-4">
              {block.items.map((item, liIdx) => (
                <li key={liIdx} className="list-disc marker:text-[#4312EE]/60">
                  {renderInlineRichSegments(item, `li-${idx}-${liIdx}`)}
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p key={idx}>
            {renderInlineRichSegments(block.text, `p-${idx}`)}
            {streaming && idx === blocks.length - 1 ? (
              <span
                className="ml-1 inline-block h-3.5 w-1.5 translate-y-0.5 rounded-full bg-[#4312EE]/75 animate-pulse"
                aria-hidden="true"
              />
            ) : null}
          </p>
        );
      })}
    </div>
  );
}
