"use client";

import { Fragment } from "react";
import type { CitationReference } from "@virallens/shared";

function renderInlineRichSegments(
  line: string,
  citeMap: ReadonlyMap<number, CitationReference>,
  onSelectCitation: (cite: CitationReference) => void,
  keyPrefix: string
) {
  // Split out inline citations `[1]`, **bold**, and `code` safely without HTML injection.
  const tokens = line.split(/(\[\d+\]|\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return tokens.map((tok, idx) => {
    const citeMatch = /^\[(\d+)\]$/.exec(tok);
    if (citeMatch) {
      const num = Number(citeMatch[1]);
      const linked = citeMap.get(num);
      if (linked) {
        return (
          <button
            key={`${keyPrefix}-${idx}`}
            type="button"
            onClick={() => onSelectCitation(linked)}
            data-testid={`inline-citation-${num}`}
            title={`Jump to ${linked.documentTitle} (${linked.sourceLabel})`}
            className="mx-0.5 inline-flex items-center rounded-md bg-brand-tint px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary ring-1 ring-brand-primary/20 transition-all hover:bg-brand-primary hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            [{num}]
          </button>
        );
      }
    }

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
          className="rounded-md bg-surface-secondary px-1.5 py-0.5 font-mono text-[12px] text-brand-primary"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }

    return <Fragment key={`${keyPrefix}-${idx}`}>{tok}</Fragment>;
  });
}

/**
 * Renders structured assistant answers safely in React with crisp dark headings,
 * bullet lists, bold labels, and clickable source citation pills.
 */
export function RichMessageContent({
  text,
  citations,
  onSelectCitation,
  animate = false,
}: {
  text: string;
  citations: readonly CitationReference[];
  onSelectCitation: (cite: CitationReference) => void;
  animate?: boolean;
}) {
  const citeMap = new Map<number, CitationReference>();
  for (const c of citations) {
    citeMap.set(c.citationNumber, c);
  }

  const lines = text.split(/\r?\n/);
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
      className={`space-y-3 text-[13.5px] leading-[1.65] text-[#273043] ${
        animate ? "animate-vl-msg-in" : ""
      }`}
    >
      {blocks.map((block, idx) => {
        if (block.kind === "heading") {
          return (
            <h4
              key={idx}
              className={`font-bold tracking-tight text-[#111827] ${
                block.level <= 2 ? "pt-1.5 first:pt-0 text-[15px]" : "pt-1 first:pt-0 text-[14px]"
              }`}
            >
              {renderInlineRichSegments(block.text, citeMap, onSelectCitation, `h-${idx}`)}
            </h4>
          );
        }

        if (block.kind === "list") {
          return (
            <ul key={idx} className="space-y-1.5 pl-4">
              {block.items.map((item, liIdx) => (
                <li key={liIdx} className="list-disc marker:text-[#667085]">
                  {renderInlineRichSegments(item, citeMap, onSelectCitation, `li-${idx}-${liIdx}`)}
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p key={idx}>
            {renderInlineRichSegments(block.text, citeMap, onSelectCitation, `p-${idx}`)}
          </p>
        );
      })}
    </div>
  );
}
