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

/**
 * Cleans unverified/empty brackets while preserving verified `[1]` / `[1, 2]` markers inline
 * when active citation handlers are present. Code blocks remain untouched.
 */
export function prepareDisplayAnswerText(
  rawText: string,
  verifiedCitationNumbers: ReadonlySet<number>
): string {
  if (verifiedCitationNumbers.size === 0) {
    return sanitizeCleanAnswerText(rawText);
  }

  let inFence = false;
  const cleanLine = (line: string): string => {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    const parts = line.split(/(`[^`\n]+`)/g);
    const cleaned = parts
      .map((part) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return part;
        }
        return part
          .replace(/\[\s*\]/g, "")
          .replace(/\[\s*E\d+(?:\s*,\s*E\d+)*\s*\]/gi, "")
          .replace(/\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]/g, (_full, inner: string) => {
            const validNums = inner
              .split(",")
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isInteger(n) && verifiedCitationNumbers.has(n));
            if (validNums.length === 0) return "";
            return validNums.map((n) => `[${n}]`).join("");
          })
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

function renderInlineRichSegments(
  line: string,
  keyPrefix: string,
  citationsByNumber?: ReadonlyMap<number, CitationReference>,
  onSelectCitation?: (cite: CitationReference) => void
) {
  // Tokenize **bold**, `code`, inline math $...$ (non-currency), and [1] citation pills safely.
  const tokens = line.split(
    /(\*\*[^*\n]+\*\*|`[^`\n]+`|\$(?!\d+(?:[.,]\d+)?\b)[^$\n]+\$|\[\d+\])/g
  );

  return tokens.map((tok, idx) => {
    if (!tok) return null;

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

    if (tok.startsWith("$") && tok.endsWith("$") && tok.length > 2) {
      return (
        <span
          key={`${keyPrefix}-${idx}`}
          className="rounded bg-[#F8F7FF] px-1 py-0.5 font-mono text-[12.5px] text-[#1E1B4B]"
        >
          {tok.slice(1, -1)}
        </span>
      );
    }

    const citeMatch = /^\[(\d+)\]$/.exec(tok);
    if (citeMatch && citationsByNumber && onSelectCitation) {
      const num = Number(citeMatch[1]);
      const cite = citationsByNumber.get(num);
      if (cite) {
        const label = cite.originalFilename ?? cite.documentTitle;
        const loc =
          cite.sourceLocation.kind === "page"
            ? `Page ${cite.pageNumber}`
            : cite.sourceLabel || `Page ${cite.pageNumber}`;
        return (
          <button
            key={`${keyPrefix}-${idx}`}
            type="button"
            data-testid={`claim-citation-${num}`}
            title={`${label} · ${loc}`}
            aria-label={`Source ${num}: ${label}, ${loc}`}
            onClick={() => onSelectCitation(cite)}
            className="mx-0.5 inline-flex h-[17px] min-w-[17px] -translate-y-0.5 items-center justify-center rounded-full bg-[#F3EFFF] px-1 text-[10px] font-bold text-[#5B21F6] ring-1 ring-[#5B21F6]/25 transition-colors hover:bg-[#5B21F6] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B21F6]"
          >
            {num}
          </button>
        );
      }
      return null;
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
    const durationMs = Math.min(620, Math.max(240, Math.round(total * 0.85)));
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 2.2);
      const targetChars = Math.min(total, Math.max(1, Math.round(total * eased)));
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

  useEffect(() => {
    if (!shouldStream) return;
    progressCbRef.current?.();
  }, [visibleText, shouldStream]);

  return { visibleText, streaming: shouldStream && revealedChars < fullText.length };
}

type ParsedBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "bullet_list"; items: string[] }
  | { kind: "ordered_list"; items: string[] }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "code"; lang: string; content: string }
  | { kind: "math"; content: string }
  | { kind: "paragraph"; text: string };

function parseTableRowCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(?:\s*:?-{3,}:?\s*\|)+(?:\s*:?-{3,}:?\s*)?\|?$/.test(trimmed);
}

/**
 * Renders adaptive, structured assistant answers safely in React with crisp dark headings,
 * bullet & numbered lists, comparison tables, code blocks, math notation, and clickable inline citations.
 */
export function RichMessageContent({
  text,
  citations,
  onSelectCitation,
  animate = false,
  onStreamProgress,
}: {
  text: string;
  citations?: readonly CitationReference[];
  onSelectCitation?: (cite: CitationReference) => void;
  animate?: boolean;
  onStreamProgress?: () => void;
}) {
  const citationsByNumber = useMemo(() => {
    const map = new Map<number, CitationReference>();
    for (const c of citations ?? []) {
      map.set(c.citationNumber, c);
    }
    return map;
  }, [citations]);

  const validNumbers = useMemo(
    () => new Set<number>(citationsByNumber.keys()),
    [citationsByNumber]
  );

  const cleanText = useMemo(
    () =>
      onSelectCitation && validNumbers.size > 0
        ? prepareDisplayAnswerText(text, validNumbers)
        : sanitizeCleanAnswerText(text),
    [text, onSelectCitation, validNumbers]
  );
  const { visibleText, streaming } = useLiquidStreamText(cleanText, animate, onStreamProgress);

  const lines = visibleText.split(/\r?\n/);
  const blocks: ParsedBlock[] = [];

  let bulletBuf: string[] = [];
  let orderedBuf: string[] = [];
  let paraBuf: string[] = [];

  function flushPara() {
    if (paraBuf.length > 0) {
      blocks.push({ kind: "paragraph", text: paraBuf.join(" ") });
      paraBuf = [];
    }
  }

  function flushBullets() {
    if (bulletBuf.length > 0) {
      blocks.push({ kind: "bullet_list", items: bulletBuf });
      bulletBuf = [];
    }
  }

  function flushOrdered() {
    if (orderedBuf.length > 0) {
      blocks.push({ kind: "ordered_list", items: orderedBuf });
      orderedBuf = [];
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const trimmed = raw.trim();

    if (trimmed.startsWith("```")) {
      flushPara();
      flushBullets();
      flushOrdered();
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j]!.trim().startsWith("```")) {
        codeLines.push(lines[j]!);
        j += 1;
      }
      blocks.push({ kind: "code", lang, content: codeLines.join("\n") });
      i = j;
      continue;
    }

    if (trimmed.startsWith("$$")) {
      flushPara();
      flushBullets();
      flushOrdered();
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        blocks.push({ kind: "math", content: trimmed.slice(2, -2).trim() });
      } else {
        const mathLines: string[] = [trimmed.slice(2)];
        let j = i + 1;
        while (j < lines.length && !lines[j]!.trim().endsWith("$$")) {
          mathLines.push(lines[j]!);
          j += 1;
        }
        if (j < lines.length) {
          mathLines.push(lines[j]!.trim().slice(0, -2));
        }
        blocks.push({ kind: "math", content: mathLines.join("\n").trim() });
        i = j;
      }
      continue;
    }

    if (!trimmed) {
      flushPara();
      flushBullets();
      flushOrdered();
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!)) {
      flushPara();
      flushBullets();
      flushOrdered();
      const headers = parseTableRowCells(trimmed);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j]!.trim().includes("|")) {
        rows.push(parseTableRowCells(lines[j]!));
        j += 1;
      }
      blocks.push({ kind: "table", headers, rows });
      i = j - 1;
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushPara();
      flushBullets();
      flushOrdered();
      blocks.push({
        kind: "heading",
        level: headingMatch[1]!.length,
        text: headingMatch[2]!,
      });
      continue;
    }

    const bulletMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      flushPara();
      flushOrdered();
      bulletBuf.push(bulletMatch[1]!);
      continue;
    }

    const orderedMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (orderedMatch) {
      flushPara();
      flushBullets();
      orderedBuf.push(orderedMatch[1]!);
      continue;
    }

    flushBullets();
    flushOrdered();
    paraBuf.push(trimmed);
  }
  flushPara();
  flushBullets();
  flushOrdered();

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
              {renderInlineRichSegments(
                block.text,
                `h-${idx}`,
                citationsByNumber,
                onSelectCitation
              )}
            </h4>
          );
        }

        if (block.kind === "bullet_list") {
          return (
            <ul key={idx} className="space-y-1.5 pl-4">
              {block.items.map((item, liIdx) => (
                <li key={liIdx} className="list-disc marker:text-[#4312EE]/60">
                  {renderInlineRichSegments(
                    item,
                    `li-${idx}-${liIdx}`,
                    citationsByNumber,
                    onSelectCitation
                  )}
                </li>
              ))}
            </ul>
          );
        }

        if (block.kind === "ordered_list") {
          return (
            <ol key={idx} className="space-y-1.5 pl-5">
              {block.items.map((item, olIdx) => (
                <li key={olIdx} className="list-decimal marker:font-semibold marker:text-[#4312EE]">
                  {renderInlineRichSegments(
                    item,
                    `ol-${idx}-${olIdx}`,
                    citationsByNumber,
                    onSelectCitation
                  )}
                </li>
              ))}
            </ol>
          );
        }

        if (block.kind === "table") {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-xl border border-line-subtle bg-white"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line-subtle bg-[#F8F9FC]">
                    {block.headers.map((h, hIdx) => (
                      <th
                        key={hIdx}
                        className="px-3 py-2 font-semibold text-[#0E0B4A] whitespace-nowrap"
                      >
                        {renderInlineRichSegments(
                          h,
                          `th-${idx}-${hIdx}`,
                          citationsByNumber,
                          onSelectCitation
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle/70">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[#FAFBFD]">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 align-top text-[#273043]">
                          {renderInlineRichSegments(
                            cell,
                            `td-${idx}-${rIdx}-${cIdx}`,
                            citationsByNumber,
                            onSelectCitation
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.kind === "code") {
          return (
            <div
              key={idx}
              className="overflow-hidden rounded-xl border border-line-subtle bg-[#F8F9FC]"
            >
              {block.lang ? (
                <div className="border-b border-line-subtle px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {block.lang}
                </div>
              ) : null}
              <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-[#0F172A]">
                <code>{block.content}</code>
              </pre>
            </div>
          );
        }

        if (block.kind === "math") {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-xl border border-[#E7DEFF] bg-[#FAF8FF] px-4 py-2.5 text-center font-mono text-[12.5px] text-[#1E1B4B]"
            >
              {block.content}
            </div>
          );
        }

        return (
          <p key={idx}>
            {renderInlineRichSegments(block.text, `p-${idx}`, citationsByNumber, onSelectCitation)}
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
