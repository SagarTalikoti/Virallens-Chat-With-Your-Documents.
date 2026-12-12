"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  DocumentExtractedUnit,
  DocumentPreviewResponse,
  SourceLocation,
} from "@virallens/shared";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileCode2,
  FileText,
  Image as ImageIcon,
  List,
  Mail,
  Table2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { PreparingDocumentGraphic } from "@/components/page-skeletons";
import { fetchRawDocumentBytes, getAuthToken } from "@/lib/api-client";
import {
  parseDocxToDocumentBlocks,
  type DocxTextRun,
  type ParsedDocxDocument,
} from "./docx-parser";
import { doesTextMatchHighlight, tokenizeCodeLine } from "./text-highlight";

export interface NonPdfViewerProps {
  preview: DocumentPreviewResponse;
  contentUrl: string;
  targetLocation: SourceLocation | null;
  highlightExcerpt?: string | null;
}

function useSmoothDocumentZoom(containerRef: React.RefObject<HTMLDivElement | null>) {
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  const targetRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  zoomRef.current = zoom;

  const animateTo = useCallback((nextTarget: number) => {
    const clamped = Math.min(2.4, Math.max(0.5, nextTarget));
    targetRef.current = clamped;
    if (rafRef.current !== null || typeof window === "undefined") return;

    const tick = () => {
      const diff = targetRef.current - zoomRef.current;
      if (Math.abs(diff) < 0.0025) {
        rafRef.current = null;
        zoomRef.current = targetRef.current;
        setZoom(targetRef.current);
        return;
      }
      const next = zoomRef.current + diff * 0.4;
      zoomRef.current = next;
      setZoom(next);
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      let dy = event.deltaY;
      if (event.deltaMode === 1) dy *= 16;
      else if (event.deltaMode === 2) dy *= el.clientHeight;
      animateTo(targetRef.current * Math.exp(-dy * 0.0028));
    };
    const onGesture = (event: Event) => event.preventDefault();
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGesture, { passive: false });
    el.addEventListener("gesturechange", onGesture, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGesture);
      el.removeEventListener("gesturechange", onGesture);
      if (rafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, [containerRef, animateTo]);

  return { zoom, animateTo };
}

function useScrollReadProgress(containerRef: React.RefObject<HTMLDivElement | null>): number {
  const [percent, setPercent] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const scrollable = el.scrollHeight - el.clientHeight;
      if (scrollable <= 16) {
        setPercent(100);
      } else {
        setPercent(Math.min(100, Math.max(0, Math.round((el.scrollTop / scrollable) * 100))));
      }
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, [containerRef]);

  return percent;
}

function ZoomToolbar({
  zoom,
  onZoom,
  leftSlot,
}: {
  zoom: number;
  onZoom: (target: number) => void;
  leftSlot?: ReactNode;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-surface-page px-3.5">
      <div className="flex min-w-0 flex-1 items-center gap-2">{leftSlot}</div>
      <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line-subtle bg-surface-secondary/50 p-0.5">
        <button
          type="button"
          onClick={() => onZoom(zoom * 0.88)}
          aria-label="Zoom out"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-primary transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
        >
          <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onZoom(1)}
          title="Reset zoom to 100%"
          className="rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-ink-primary tabular-nums transition-colors hover:bg-white"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => onZoom(zoom * 1.14)}
          aria-label="Zoom in"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-primary transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
        >
          <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function useRawDocumentBytes(documentId: string, versionId: string, enabled: boolean) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      setBytes(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchRawDocumentBytes(documentId, versionId)
      .then((buf) => {
        if (!cancelled) setBytes(buf);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load document file.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [documentId, versionId, enabled]);

  return { bytes, loading, error };
}

function AuthenticatedImage({
  src,
  alt,
  zoom,
  onDimensions,
}: {
  src: string;
  alt: string;
  zoom: number;
  onDimensions?: (dims: { width: number; height: number }) => void;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    setFailed(false);

    void (async () => {
      try {
        const token = await getAuthToken();
        const res = await fetch(src, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (!res.ok) {
          if (!cancelled) setFailed(true);
          return;
        }
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setObjectUrl(createdUrl);
        } else {
          URL.revokeObjectURL(createdUrl);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src]);

  if (failed) {
    return (
      <p className="text-center text-xs text-status-error">Unable to load image file preview.</p>
    );
  }
  if (!objectUrl) {
    return <PreparingDocumentGraphic label="Preparing..." />;
  }
  return (
    <div className="flex min-h-full items-start justify-center p-4">
      <img
        src={objectUrl}
        alt={alt}
        onLoad={(e) => {
          onDimensions?.({
            width: e.currentTarget.naturalWidth,
            height: e.currentTarget.naturalHeight,
          });
        }}
        style={{
          width: `${Math.round(zoom * 100)}%`,
          maxWidth: zoom <= 1 ? "100%" : "none",
        }}
        className="rounded-lg border border-line-subtle bg-white object-contain shadow-[0_3px_14px_rgba(15,23,42,0.07)]"
      />
    </div>
  );
}

function sanitizeStaticHtml(rawHtml: string): string {
  const cleaned = rawHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object\b[\s\S]*?<\/object>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/<form\b[\s\S]*?<\/form>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/@import\b[^;]+;?/gi, "")
    .replace(/url\s*\(\s*(['"]?)\s*https?:[^)]*\)/gi, "none")
    .replace(/\s(on[a-z]+|srcdoc|formaction)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, "blocked:");

  const cspMeta =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:;\">";
  if (/<head\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head\b[^>]*>/i, (match) => `${match}${cspMeta}`);
  }
  return `<!doctype html><html><head>${cspMeta}</head><body>${cleaned}</body></html>`;
}

function renderDocxRuns(runs: DocxTextRun[]): ReactNode {
  return runs.map((run, idx) => {
    if (run.kind === "image" && run.imageUrl) {
      return (
        <img
          key={idx}
          src={run.imageUrl}
          alt={run.imageAlt ?? "Embedded image"}
          className="my-2 inline-block max-h-96 max-w-full rounded border border-line-subtle/60 object-contain"
        />
      );
    }
    const content = run.text ?? "";
    let node: ReactNode = content;
    if (run.bold) node = <strong>{node}</strong>;
    if (run.italic) node = <em>{node}</em>;
    if (run.underline) node = <u>{node}</u>;
    if (run.strike) node = <s>{node}</s>;
    if (run.href) {
      node = (
        <a
          href={run.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand-primary underline"
        >
          {node}
        </a>
      );
    }
    return (
      <span key={idx} style={run.color ? { color: run.color } : undefined}>
        {node}
      </span>
    );
  });
}

function renderInlineMarkdown(text: string): ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded bg-surface-secondary px-1.5 py-0.5 font-mono text-[12px] text-ink-primary"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(part);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand-primary underline"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function MarkdownDocumentSheet({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/^\uFEFF/, "").split(/\r?\n/);
  const nodes: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      i += 1;
      nodes.push(
        <pre
          key={`code-${i}`}
          className="my-3 overflow-x-auto rounded-lg border border-line-subtle bg-[#F8FAFC] p-3.5 font-mono text-xs leading-relaxed text-ink-primary"
        >
          {codeLines.join("\n")}
        </pre>
      );
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      nodes.push(<hr key={`hr-${i}`} className="my-4 border-line-subtle" />);
      i += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading?.[1] && heading[2]) {
      const lvl = heading[1].length;
      const cls =
        lvl === 1
          ? "mt-5 mb-2.5 text-xl font-bold tracking-tight text-ink-primary"
          : lvl === 2
            ? "mt-4 mb-2 text-lg font-semibold text-ink-primary"
            : "mt-3.5 mb-1.5 text-sm font-semibold text-ink-primary";
      nodes.push(
        <div key={`h-${i}`} data-outline-idx={`md-${i}`} className={cls}>
          {renderInlineMarkdown(heading[2])}
        </div>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      nodes.push(
        <blockquote
          key={`q-${i}`}
          className="my-3 border-l-2 border-brand-primary/50 pl-4 text-sm italic text-ink-secondary"
        >
          {renderInlineMarkdown(quoteLines.join(" "))}
        </blockquote>
      );
      continue;
    }

    if (
      i + 1 < lines.length &&
      trimmed.includes("|") &&
      /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]!.trim())
    ) {
      const splitRow = (r: string) =>
        r
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = splitRow(trimmed);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j]!.includes("|")) {
        rows.push(splitRow(lines[j]!));
        j += 1;
      }
      i = j;
      nodes.push(
        <div key={`tbl-${i}`} className="my-3 overflow-x-auto">
          <table className="w-full border-collapse border border-line-subtle text-left text-xs">
            <thead>
              <tr className="bg-surface-secondary">
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="border border-line-subtle px-3 py-2 font-semibold">
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="border border-line-subtle px-3 py-2">
                      {renderInlineMarkdown(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      const ordered = /^\d+\.\s+/.test(trimmed);
      while (
        i < lines.length &&
        (/^[-*+]\s+/.test(lines[i]!.trim()) || /^\d+\.\s+/.test(lines[i]!.trim()))
      ) {
        items.push(lines[i]!.trim().replace(/^([-*+]|\d+\.)\s+/, ""));
        i += 1;
      }
      const Tag = ordered ? "ol" : "ul";
      nodes.push(
        <Tag
          key={`list-${i}`}
          className={`my-2 space-y-1 pl-6 text-sm leading-relaxed text-ink-primary ${
            ordered ? "list-decimal" : "list-disc"
          }`}
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </Tag>
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim().length > 0 &&
      !/^(#{1,6}\s|```|>|[-*+]\s|\d+\.\s|---+$|\*\*\*+$)/.test(lines[i]!.trim())
    ) {
      paraLines.push(lines[i]!.trim());
      i += 1;
    }
    nodes.push(
      <p key={`p-${i}`} className="my-2 text-sm leading-relaxed text-ink-primary">
        {renderInlineMarkdown(paraLines.join(" "))}
      </p>
    );
  }

  return <div>{nodes}</div>;
}

function ContinuousUnitsDocumentSheet({
  units,
  targetLocation,
  highlightExcerpt,
  targetRef,
}: {
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
  highlightExcerpt?: string | null;
  targetRef: React.MutableRefObject<HTMLDivElement | HTMLTableRowElement | null>;
}) {
  let lastHeading: string | null = null;
  let headingCounter = 0;

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-ink-primary">
      {units.map((unit) => {
        const isMatchedUnit = doesUnitMatchLocation(unit, targetLocation, highlightExcerpt);
        const showHeading =
          unit.sectionTitle &&
          unit.sectionTitle !== "Document" &&
          unit.sectionTitle !== lastHeading;
        const outlineId = showHeading ? `unit-${headingCounter++}` : undefined;
        if (unit.sectionTitle) {
          lastHeading = unit.sectionTitle;
        }

        return (
          <div
            key={unit.id}
            data-testid={isMatchedUnit ? "matched-source-unit" : "source-unit"}
            ref={
              isMatchedUnit
                ? (el) => {
                    if (el) targetRef.current = el;
                  }
                : undefined
            }
            className={isMatchedUnit ? "rounded bg-brand-tint/45 px-2 py-1" : undefined}
          >
            {showHeading ? (
              <h3
                data-outline-idx={outlineId}
                className="mb-1 mt-4 text-base font-semibold text-ink-primary first:mt-0"
              >
                {unit.sectionTitle}
              </h3>
            ) : null}

            {unit.contentType === "table" && unit.tables.length > 0 ? (
              <div className="my-2 space-y-2 overflow-x-auto">
                {unit.tables.map((tbl, tIdx) => (
                  <table
                    key={tIdx}
                    className="w-full border-collapse border border-line-subtle text-left text-xs"
                  >
                    <thead>
                      <tr className="bg-surface-secondary">
                        {tbl.headers.map((h, hIdx) => (
                          <th
                            key={hIdx}
                            className="border border-line-subtle px-2.5 py-1.5 font-semibold text-ink-primary"
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {tbl.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="bg-white">
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="border border-line-subtle px-2.5 py-1.5 text-ink-primary"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ))}
              </div>
            ) : (
              <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink-primary">
                {unit.content}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EmailDocumentView({
  rawEmail,
  units,
  targetLocation,
  highlightExcerpt,
  targetRef,
}: {
  rawEmail: string | null;
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
  highlightExcerpt?: string | null;
  targetRef: React.MutableRefObject<HTMLDivElement | HTMLTableRowElement | null>;
}) {
  const parsed = useMemo(() => {
    if (!rawEmail) return null;
    const splitIdx = rawEmail.search(/\r?\n\r?\n/);
    const headerBlock = splitIdx >= 0 ? rawEmail.slice(0, splitIdx) : "";
    const body = splitIdx >= 0 ? rawEmail.slice(splitIdx).replace(/^\r?\n\r?\n/, "") : rawEmail;
    const readHeader = (name: string) => {
      const m = new RegExp(`^${name}:\\s*(.+)$`, "im").exec(headerBlock);
      return m?.[1]?.trim() ?? null;
    };
    return {
      subject: readHeader("Subject"),
      from: readHeader("From"),
      to: readHeader("To"),
      date: readHeader("Date"),
      body: body.trim(),
    };
  }, [rawEmail]);

  const subjectFromUnits =
    units.find((u) => u.sourceLocation.kind === "email_message" && u.sourceLocation.subject)
      ?.sourceLocation.kind === "email_message"
      ? (
          units.find((u) => u.sourceLocation.kind === "email_message")?.sourceLocation as Extract<
            SourceLocation,
            { kind: "email_message" }
          >
        ).subject
      : null;

  return (
    <div className="mx-auto max-w-[760px] rounded-xl border border-line-subtle bg-white shadow-[0_3px_14px_rgba(15,23,42,0.07)]">
      <div className="border-b border-line-subtle bg-[#FAFBFD] px-6 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand-primary">
            <Mail className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-base font-semibold text-ink-primary">
              {parsed?.subject ?? subjectFromUnits ?? "Email Message"}
            </h2>
            {parsed?.from ? (
              <p className="text-xs text-ink-secondary">
                <span className="font-medium text-ink-primary">From:</span> {parsed.from}
              </p>
            ) : null}
            {parsed?.to ? (
              <p className="text-xs text-ink-secondary">
                <span className="font-medium text-ink-primary">To:</span> {parsed.to}
              </p>
            ) : null}
            {parsed?.date ? (
              <p className="text-xs text-ink-secondary">
                <span className="font-medium text-ink-primary">Date:</span> {parsed.date}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="px-6 py-5">
        {parsed?.body ? (
          <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-ink-primary">
            {parsed.body}
          </pre>
        ) : (
          <ContinuousUnitsDocumentSheet
            units={units}
            targetLocation={targetLocation}
            highlightExcerpt={highlightExcerpt}
            targetRef={targetRef}
          />
        )}
      </div>
    </div>
  );
}

export function NonPdfViewer({
  preview,
  contentUrl,
  targetLocation,
  highlightExcerpt,
}: NonPdfViewerProps) {
  const targetRef = useRef<HTMLDivElement | HTMLTableRowElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const outlineMenuRef = useRef<HTMLDivElement | null>(null);
  const { zoom, animateTo } = useSmoothDocumentZoom(scrollContainerRef);
  const scrollPercent = useScrollReadProgress(scrollContainerRef);
  const [imageDims, setImageDims] = useState<{ width: number; height: number } | null>(null);
  const [outlineMenuOpen, setOutlineMenuOpen] = useState(false);

  const fmt = preview.detectedFormat.toLowerCase();
  const needsRawFile =
    preview.formatCategory === "code" ||
    fmt === "docx" ||
    fmt === "txt" ||
    fmt === "markdown" ||
    fmt === "md" ||
    fmt === "json" ||
    fmt === "xml" ||
    fmt === "html" ||
    fmt === "htm" ||
    fmt === "eml";

  const { bytes: rawBytes, loading: rawLoading } = useRawDocumentBytes(
    preview.documentId,
    preview.versionId,
    needsRawFile
  );

  const [parsedDocx, setParsedDocx] = useState<ParsedDocxDocument | null>(null);
  const [docxParsing, setDocxParsing] = useState(false);

  useEffect(() => {
    if (fmt !== "docx" || !rawBytes) {
      setParsedDocx(null);
      setDocxParsing(false);
      return;
    }
    let cancelled = false;
    let currentParsed: ParsedDocxDocument | null = null;
    setDocxParsing(true);
    void parseDocxToDocumentBlocks(rawBytes)
      .then((doc) => {
        if (cancelled) {
          doc.revokeUrls();
          return;
        }
        currentParsed = doc;
        setParsedDocx(doc);
      })
      .catch(() => {
        if (!cancelled) setParsedDocx(null);
      })
      .finally(() => {
        if (!cancelled) setDocxParsing(false);
      });

    return () => {
      cancelled = true;
      currentParsed?.revokeUrls();
    };
  }, [fmt, rawBytes]);

  const rawText = useMemo(() => {
    if (!rawBytes || fmt === "docx") return null;
    try {
      return new TextDecoder("utf-8").decode(rawBytes);
    } catch {
      return null;
    }
  }, [rawBytes, fmt]);

  const formattedJson = useMemo(() => {
    if (fmt !== "json" || !rawText) return null;
    try {
      return JSON.stringify(JSON.parse(rawText), null, 2);
    } catch {
      return rawText;
    }
  }, [fmt, rawText]);

  const outlineSections = useMemo(() => {
    const items: Array<{ id: string; title: string }> = [];
    if (fmt === "docx" && parsedDocx) {
      parsedDocx.blocks.forEach((b, idx) => {
        if (b.kind === "heading") {
          const text = b.runs
            .map((r) => r.text ?? "")
            .join("")
            .trim();
          if (text) items.push({ id: `docx-${idx}`, title: text });
        }
      });
      return items;
    }
    if ((fmt === "markdown" || fmt === "md") && rawText) {
      const lines = rawText.replace(/^\uFEFF/, "").split(/\r?\n/);
      let inCode = false;
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("```")) {
          inCode = !inCode;
          return;
        }
        if (inCode) return;
        const m = /^(#{1,6})\s+(.+)$/.exec(trimmed);
        if (m?.[2]) {
          items.push({ id: `md-${idx + 1}`, title: m[2].trim() });
        }
      });
      return items;
    }
    let lastTitle: string | null = null;
    let counter = 0;
    for (const u of preview.units) {
      if (u.sectionTitle && u.sectionTitle !== "Document" && u.sectionTitle !== lastTitle) {
        items.push({ id: `unit-${counter++}`, title: u.sectionTitle });
        lastTitle = u.sectionTitle;
      }
    }
    return items;
  }, [fmt, parsedDocx, rawText, preview.units]);

  const docStats = useMemo(() => {
    const sourceText =
      formattedJson ??
      rawText ??
      (parsedDocx
        ? parsedDocx.blocks
            .map((b) =>
              b.kind === "table"
                ? b.rows.flatMap((r) => r.flatMap((c) => c.runs.map((x) => x.text ?? ""))).join(" ")
                : b.runs.map((x) => x.text ?? "").join("")
            )
            .join("\n")
        : preview.units.map((u) => u.content).join("\n"));
    const trimmed = sourceText.trim();
    if (!trimmed) return { lines: 0, words: 0 };
    const lines = trimmed.split(/\r?\n/).length;
    const words = trimmed.split(/\s+/).filter(Boolean).length;
    return { lines, words };
  }, [formattedJson, rawText, parsedDocx, preview.units]);

  useEffect(() => {
    if (!outlineMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (outlineMenuRef.current && !outlineMenuRef.current.contains(e.target as Node)) {
        setOutlineMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onOutside);
    return () => window.removeEventListener("mousedown", onOutside);
  }, [outlineMenuOpen]);

  useEffect(() => {
    targetRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [preview.versionId, targetLocation, highlightExcerpt]);

  const jumpToOutline = (id: string) => {
    setOutlineMenuOpen(false);
    const el = scrollContainerRef.current?.querySelector(`[data-outline-idx="${id}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  if (preview.formatCategory === "spreadsheet") {
    return <SpreadsheetViewer units={preview.units} targetLocation={targetLocation} />;
  }

  if (preview.formatCategory === "presentation") {
    return <PresentationViewer units={preview.units} targetLocation={targetLocation} />;
  }

  if (preview.formatCategory === "code") {
    return (
      <CodeViewer
        rawText={rawText}
        loading={rawLoading}
        units={preview.units}
        targetLocation={targetLocation}
        filename={preview.originalFilename}
      />
    );
  }

  if (preview.formatCategory === "image") {
    const canImgRender = fmt !== "tiff";
    return (
      <div className="flex h-full min-h-0 flex-col bg-surface-shell">
        <ZoomToolbar
          zoom={zoom}
          onZoom={animateTo}
          leftSlot={
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line-subtle bg-surface-secondary/70 px-2.5 py-1 font-medium text-ink-primary">
                <ImageIcon className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                <span className="uppercase">{fmt}</span>
              </span>
              {imageDims ? (
                <span className="text-[11px] font-medium text-ink-secondary tabular-nums">
                  {imageDims.width} × {imageDims.height} px
                </span>
              ) : null}
            </div>
          }
        />
        <div
          ref={scrollContainerRef}
          data-lenis-prevent="true"
          style={{ WebkitOverflowScrolling: "touch" }}
          className="min-h-0 flex-1 overflow-auto overscroll-contain"
        >
          {canImgRender ? (
            <AuthenticatedImage
              src={contentUrl}
              alt={preview.title}
              zoom={zoom}
              onDimensions={setImageDims}
            />
          ) : (
            <div className="mx-auto my-6 max-w-[760px] rounded-lg border border-line-subtle bg-white p-8 shadow-sm">
              <ContinuousUnitsDocumentSheet
                units={preview.units}
                targetLocation={targetLocation}
                highlightExcerpt={highlightExcerpt}
                targetRef={targetRef}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  if (fmt === "html" || fmt === "htm") {
    if (rawLoading) {
      return <PreparingDocumentGraphic label="Preparing..." />;
    }
    if (rawText) {
      const safeHtml = sanitizeStaticHtml(rawText);
      const htmlLines = rawText.split(/\r?\n/).length;
      return (
        <div className="flex h-full min-h-0 flex-col bg-surface-shell">
          <ZoomToolbar
            zoom={zoom}
            onZoom={animateTo}
            leftSlot={
              <div className="flex items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-line-subtle bg-surface-secondary/70 px-2.5 py-1 font-medium text-ink-primary">
                  <FileCode2 className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                  <span>HTML Preview</span>
                </span>
                <span className="text-[11px] font-medium text-ink-secondary tabular-nums">
                  {htmlLines} lines
                </span>
              </div>
            }
          />
          <iframe
            title={`${preview.title} preview`}
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={safeHtml}
            className="min-h-0 w-full flex-1 border-0 bg-white"
          />
        </div>
      );
    }
  }

  const isPreparing = (needsRawFile && rawLoading) || (fmt === "docx" && docxParsing);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-shell">
      <ZoomToolbar
        zoom={zoom}
        onZoom={animateTo}
        leftSlot={
          <div className="flex items-center gap-2 text-xs">
            {outlineSections.length > 0 ? (
              <div ref={outlineMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setOutlineMenuOpen((v) => !v)}
                  className="inline-flex h-7 max-w-[190px] items-center gap-1.5 rounded-lg border border-line-subtle bg-surface-secondary/60 px-2.5 text-[11px] font-semibold text-ink-primary transition-colors hover:bg-surface-secondary"
                >
                  <List className="h-3.5 w-3.5 shrink-0 text-brand-primary" aria-hidden="true" />
                  <span className="truncate">Sections ({outlineSections.length})</span>
                  <ChevronDown
                    className={`h-3 w-3 shrink-0 text-ink-secondary transition-transform ${
                      outlineMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {outlineMenuOpen ? (
                  <div className="absolute left-0 top-9 z-40 max-h-64 w-64 overflow-y-auto rounded-xl border border-line-subtle bg-white p-1.5 shadow-lg">
                    {outlineSections.map((sec) => (
                      <button
                        key={sec.id}
                        type="button"
                        onClick={() => jumpToOutline(sec.id)}
                        className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs text-ink-primary hover:bg-brand-tint/60 hover:text-brand-primary"
                      >
                        {sec.title}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line-subtle bg-surface-secondary/60 px-2.5 py-1 text-[11px] font-semibold uppercase text-ink-primary">
                <FileText className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                <span>{fmt}</span>
              </span>
            )}

            {!isPreparing && docStats.words > 0 ? (
              <span className="hidden text-[11px] font-medium text-ink-secondary tabular-nums sm:inline">
                {fmt === "json" || fmt === "xml"
                  ? `${docStats.lines.toLocaleString()} lines`
                  : `${docStats.words.toLocaleString()} words`}
              </span>
            ) : null}

            <span className="rounded-md bg-brand-tint/70 px-2 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
              {scrollPercent}%
            </span>
          </div>
        }
      />
      <div
        ref={scrollContainerRef}
        data-lenis-prevent="true"
        style={{ WebkitOverflowScrolling: "touch" }}
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-3 sm:p-6"
      >
        {isPreparing ? (
          <PreparingDocumentGraphic label="Preparing..." />
        ) : preview.formatCategory === "email" ? (
          <div style={{ zoom }} className="origin-top">
            <EmailDocumentView
              rawEmail={rawText}
              units={preview.units}
              targetLocation={targetLocation}
              highlightExcerpt={highlightExcerpt}
              targetRef={targetRef}
            />
          </div>
        ) : fmt === "docx" && parsedDocx && parsedDocx.blocks.length > 0 ? (
          <div
            style={{
              maxWidth: Math.round(760 * zoom),
              width: zoom > 1 ? Math.round(760 * zoom) : "100%",
            }}
            className="mx-auto rounded-lg border border-line-subtle bg-white px-5 py-7 shadow-[0_3px_14px_rgba(15,23,42,0.07)] sm:px-12 sm:py-10"
          >
            <div
              style={{ fontSize: `${Math.round(14 * zoom)}px` }}
              className="space-y-3 text-ink-primary"
            >
              {parsedDocx.blocks.map((block, bIdx) => {
                if (block.kind === "heading") {
                  const alignClass =
                    block.align === "center"
                      ? "text-center"
                      : block.align === "right"
                        ? "text-right"
                        : block.align === "justify"
                          ? "text-justify"
                          : "text-left";
                  const sizeClass =
                    block.level === 1
                      ? "text-[1.45em] font-bold mt-4 mb-2"
                      : block.level === 2
                        ? "text-[1.2em] font-semibold mt-3.5 mb-1.5"
                        : "text-[1.05em] font-semibold mt-2.5 mb-1";
                  return (
                    <div
                      key={bIdx}
                      data-outline-idx={`docx-${bIdx}`}
                      className={`${sizeClass} ${alignClass} leading-snug`}
                    >
                      {renderDocxRuns(block.runs)}
                    </div>
                  );
                }
                if (block.kind === "table") {
                  return (
                    <div key={bIdx} className="my-3 overflow-x-auto">
                      <table className="w-full border-collapse border border-line-subtle text-left text-[0.88em]">
                        <tbody>
                          {block.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className={rIdx === 0 ? "bg-surface-secondary/70" : "bg-white"}
                            >
                              {row.map((cell, cIdx) => {
                                const CellTag = cell.isHeader ? "th" : "td";
                                return (
                                  <CellTag
                                    key={cIdx}
                                    className="border border-line-subtle px-2.5 py-1.5 align-top whitespace-pre-wrap"
                                  >
                                    {renderDocxRuns(cell.runs)}
                                  </CellTag>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                }
                const alignClass =
                  block.align === "center"
                    ? "text-center"
                    : block.align === "right"
                      ? "text-right"
                      : block.align === "justify"
                        ? "text-justify"
                        : "text-left";
                return (
                  <p
                    key={bIdx}
                    className={`${alignClass} whitespace-pre-wrap leading-relaxed ${
                      block.isListItem ? "pl-5 before:mr-2 before:content-['•']" : ""
                    }`}
                  >
                    {renderDocxRuns(block.runs)}
                  </p>
                );
              })}
            </div>
          </div>
        ) : (fmt === "markdown" || fmt === "md") && rawText ? (
          <div
            style={{
              maxWidth: Math.round(760 * zoom),
              width: zoom > 1 ? Math.round(760 * zoom) : "100%",
              zoom,
            }}
            className="mx-auto rounded-lg border border-line-subtle bg-white px-5 py-7 shadow-[0_3px_14px_rgba(15,23,42,0.07)] sm:px-11 sm:py-9"
          >
            <MarkdownDocumentSheet markdown={rawText} />
          </div>
        ) : (fmt === "json" || fmt === "xml") && (formattedJson ?? rawText) ? (
          <div
            style={{ zoom }}
            className="mx-auto max-w-[840px] rounded-lg border border-line-subtle bg-white p-5 shadow-[0_3px_14px_rgba(15,23,42,0.07)]"
          >
            <pre className="overflow-x-auto whitespace-pre font-mono text-xs leading-6 text-ink-primary">
              {formattedJson ?? rawText}
            </pre>
          </div>
        ) : fmt === "txt" && rawText ? (
          <div
            style={{ zoom }}
            className="mx-auto max-w-[760px] rounded-lg border border-line-subtle bg-white px-8 py-9 shadow-[0_3px_14px_rgba(15,23,42,0.07)]"
          >
            <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-ink-primary">
              {rawText}
            </pre>
          </div>
        ) : preview.units.length === 0 ? (
          <p className="rounded-md border border-line-subtle bg-white p-6 text-center text-xs text-ink-secondary">
            No preview content available for this document.
          </p>
        ) : (
          <div
            style={{ zoom }}
            className="mx-auto max-w-[760px] rounded-lg border border-line-subtle bg-white px-8 py-9 shadow-[0_3px_14px_rgba(15,23,42,0.07)] sm:px-11"
          >
            <ContinuousUnitsDocumentSheet
              units={preview.units}
              targetLocation={targetLocation}
              highlightExcerpt={highlightExcerpt}
              targetRef={targetRef}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function doesUnitMatchLocation(
  unit: DocumentExtractedUnit,
  targetLocation: SourceLocation | null,
  highlightExcerpt?: string | null
): boolean {
  if (!targetLocation) {
    return doesTextMatchHighlight(unit.content, highlightExcerpt);
  }
  if (
    targetLocation.kind === "section" &&
    unit.sourceLocation.kind === "section" &&
    unit.sourceLocation.sectionTitle === targetLocation.sectionTitle
  ) {
    if (
      targetLocation.paragraphIndex !== undefined &&
      unit.sourceLocation.paragraphIndex !== undefined
    ) {
      return unit.sourceLocation.paragraphIndex === targetLocation.paragraphIndex;
    }
    if (highlightExcerpt && highlightExcerpt.trim().length >= 8) {
      return doesTextMatchHighlight(unit.content, highlightExcerpt);
    }
    return true;
  }
  if (
    targetLocation.kind === "email_message" &&
    unit.sourceLocation.kind === "email_message" &&
    unit.sourceLocation.section === targetLocation.section
  ) {
    return true;
  }
  if (
    targetLocation.kind === "structured_text" &&
    unit.sourceLocation.kind === "structured_text" &&
    unit.sourceLocation.pathOrHeading === targetLocation.pathOrHeading
  ) {
    return true;
  }
  return false;
}

function SpreadsheetViewer({
  units,
  targetLocation,
}: {
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { zoom, animateTo } = useSmoothDocumentZoom(scrollRef);
  const scrollPercent = useScrollReadProgress(scrollRef);

  const sheetNames = useMemo(() => {
    const names = new Set<string>();
    for (const u of units) {
      if (u.sourceLocation.kind === "sheet_row") names.add(u.sourceLocation.sheetName);
      else if (u.sectionTitle) names.add(u.sectionTitle);
    }
    return names.size > 0 ? [...names] : ["Sheet1"];
  }, [units]);

  const targetSheet =
    targetLocation?.kind === "sheet_row" ? targetLocation.sheetName : sheetNames[0]!;
  const [activeSheet, setActiveSheet] = useState<string>(targetSheet);
  const highlightRowRef = useRef<HTMLTableRowElement | null>(null);

  useEffect(() => {
    if (targetLocation?.kind === "sheet_row") {
      setActiveSheet(targetLocation.sheetName);
    }
  }, [targetLocation]);

  useEffect(() => {
    highlightRowRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeSheet, targetLocation]);

  const sheetUnits = units.filter((u) =>
    u.sourceLocation.kind === "sheet_row"
      ? u.sourceLocation.sheetName === activeSheet
      : (u.sectionTitle ?? "Sheet1") === activeSheet
  );

  // Merge contiguous chunked sheet units into one continuous native spreadsheet grid
  const mergedSheet = useMemo(() => {
    const headers = sheetUnits.find((u) => u.tables[0]?.headers.length)?.tables[0]?.headers ?? [];
    const rows: Array<{ rowNumber: number; cells: string[] }> = [];
    for (const u of sheetUnits) {
      const tbl = u.tables[0];
      if (!tbl) continue;
      const baseRow =
        u.sourceLocation.kind === "sheet_row" ? u.sourceLocation.rowStart : rows.length + 2;
      tbl.rows.forEach((cells, idx) => {
        rows.push({ rowNumber: baseRow + idx, cells });
      });
    }
    return { headers, rows };
  }, [sheetUnits]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-shell">
      <ZoomToolbar
        zoom={zoom}
        onZoom={animateTo}
        leftSlot={
          <div className="flex items-center gap-2 overflow-x-auto">
            {sheetNames.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setActiveSheet(name)}
                data-testid={`sheet-tab-${name}`}
                className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
                  activeSheet === name
                    ? "bg-brand-primary text-white"
                    : "border border-line-subtle bg-surface-secondary text-ink-secondary hover:text-ink-primary"
                }`}
              >
                {name}
              </button>
            ))}
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line-subtle bg-surface-secondary/60 px-2 py-0.5 text-[11px] font-medium text-ink-secondary tabular-nums">
              <Table2 className="h-3 w-3 text-brand-primary" aria-hidden="true" />
              <span>
                {mergedSheet.rows.length} rows × {mergedSheet.headers.length} cols
              </span>
            </span>
            <span className="shrink-0 rounded-md bg-brand-tint/70 px-2 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
              {scrollPercent}%
            </span>
          </div>
        }
      />

      <div
        ref={scrollRef}
        data-lenis-prevent="true"
        style={{ WebkitOverflowScrolling: "touch" }}
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-3 sm:p-4"
      >
        {mergedSheet.headers.length > 0 ? (
          <div
            style={{ zoom }}
            className="overflow-x-auto rounded-md border border-line-subtle bg-white shadow-2xs"
          >
            <table className="w-full border-collapse text-left text-xs tabular-nums">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-line-subtle bg-[#F8FAFC]">
                  <th className="w-14 border-r border-line-subtle px-2.5 py-2 font-medium text-ink-secondary">
                    #
                  </th>
                  {mergedSheet.headers.map((h, idx) => (
                    <th
                      key={idx}
                      className="border-r border-line-subtle px-3 py-2 font-semibold text-ink-primary"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {mergedSheet.rows.map((entry, idx) => {
                  const inTargetRange =
                    targetLocation?.kind === "sheet_row" &&
                    targetLocation.sheetName === activeSheet &&
                    entry.rowNumber >= targetLocation.rowStart &&
                    entry.rowNumber <= targetLocation.rowEnd;
                  return (
                    <tr
                      key={idx}
                      ref={
                        inTargetRange &&
                        targetLocation?.kind === "sheet_row" &&
                        entry.rowNumber === targetLocation.rowStart
                          ? highlightRowRef
                          : undefined
                      }
                      data-testid={inTargetRange ? "highlighted-sheet-row" : undefined}
                      className={
                        inTargetRange
                          ? "border-b border-blue-200 bg-brand-tint/60"
                          : "border-b border-line-subtle bg-white hover:bg-[#FAFBFD]"
                      }
                    >
                      <td className="border-r border-line-subtle bg-[#FAFBFD] px-2.5 py-2 align-top font-medium text-ink-secondary">
                        {entry.rowNumber}
                      </td>
                      {entry.cells.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="max-w-[260px] break-words border-r border-line-subtle px-3 py-2 align-top text-ink-primary"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-2 rounded-md border border-line-subtle bg-white p-5">
            {sheetUnits.map((u) => (
              <pre key={u.id} className="whitespace-pre-wrap text-xs text-ink-primary">
                {u.content}
              </pre>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PresentationViewer({
  units,
  targetLocation,
}: {
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { zoom, animateTo } = useSmoothDocumentZoom(scrollRef);

  const slides = useMemo(() => {
    return units.map((u, idx) => ({
      unit: u,
      slideNumber: u.sourceLocation.kind === "slide" ? u.sourceLocation.slideNumber : idx + 1,
      slideTitle:
        (u.sourceLocation.kind === "slide" ? u.sourceLocation.slideTitle : u.sectionTitle) ??
        `Slide ${idx + 1}`,
    }));
  }, [units]);

  const targetSlideNum =
    targetLocation?.kind === "slide" ? targetLocation.slideNumber : (slides[0]?.slideNumber ?? 1);
  const [activeSlideNumber, setActiveSlideNumber] = useState<number>(targetSlideNum);

  useEffect(() => {
    if (targetLocation?.kind === "slide") {
      setActiveSlideNumber(targetLocation.slideNumber);
    }
  }, [targetLocation]);

  const currentIdx = Math.max(
    0,
    slides.findIndex((s) => s.slideNumber === activeSlideNumber)
  );
  const current = slides[currentIdx];

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-shell">
      <ZoomToolbar
        zoom={zoom}
        onZoom={animateTo}
        leftSlot={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentIdx <= 0}
              onClick={() => setActiveSlideNumber(slides[currentIdx - 1]!.slideNumber)}
              aria-label="Previous slide"
              className="rounded-md border border-line-subtle bg-white p-1 text-ink-primary hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span data-testid="slide-indicator" className="px-2 text-xs font-medium tabular-nums">
              Slide {current?.slideNumber ?? 1} of {Math.max(1, slides.length)}
            </span>
            <button
              type="button"
              disabled={currentIdx >= slides.length - 1}
              onClick={() => setActiveSlideNumber(slides[currentIdx + 1]!.slideNumber)}
              aria-label="Next slide"
              className="rounded-md border border-line-subtle bg-white p-1 text-ink-primary hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        }
      />

      <div
        ref={scrollRef}
        data-lenis-prevent="true"
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-6"
      >
        {current ? (
          <div
            style={{ zoom }}
            className="mx-auto flex aspect-[16/10] max-w-3xl flex-col justify-between rounded-xl border border-line-subtle bg-white p-8 shadow-[0_6px_22px_rgba(15,23,42,0.08)]"
          >
            <div>
              <h3 className="border-b border-line-subtle pb-3 text-lg font-semibold text-ink-primary">
                {current.slideTitle}
              </h3>
              <pre className="mt-5 whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink-primary">
                {current.unit.content}
              </pre>
            </div>
            <div className="flex justify-end pt-4 text-[11px] font-medium text-ink-secondary tabular-nums">
              {current.slideNumber} / {slides.length}
            </div>
          </div>
        ) : (
          <p className="text-center text-xs text-ink-secondary">No slides available.</p>
        )}
      </div>
    </div>
  );
}

function CodeViewer({
  rawText,
  loading,
  units,
  targetLocation,
  filename,
}: {
  rawText: string | null;
  loading: boolean;
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
  filename: string;
}) {
  const firstHighlightedRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { zoom, animateTo } = useSmoothDocumentZoom(scrollRef);

  const lines = useMemo(() => {
    if (rawText !== null) {
      return rawText.split(/\r?\n/).map((code, idx) => ({ lineNum: idx + 1, code }));
    }
    const out: Array<{ lineNum: number; code: string }> = [];
    for (const u of units) {
      const baseLine = u.sourceLocation.kind === "code_lines" ? u.sourceLocation.lineStart : 1;
      u.content.split("\n").forEach((raw, idx) => {
        const prefixMatch = /^(\d+):\s?(.*)$/.exec(raw);
        if (prefixMatch) {
          out.push({ lineNum: Number(prefixMatch[1]), code: prefixMatch[2] ?? "" });
        } else {
          out.push({ lineNum: baseLine + idx, code: raw });
        }
      });
    }
    return out;
  }, [rawText, units]);

  const targetStart = targetLocation?.kind === "code_lines" ? targetLocation.lineStart : null;
  const targetEnd = targetLocation?.kind === "code_lines" ? targetLocation.lineEnd : null;

  useEffect(() => {
    firstHighlightedRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [targetStart, targetEnd]);

  if (loading && lines.length === 0) {
    return <PreparingDocumentGraphic label="Preparing..." />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-page">
      <ZoomToolbar
        zoom={zoom}
        onZoom={animateTo}
        leftSlot={
          <div className="flex items-center gap-2.5 text-xs">
            <span className="truncate font-mono font-medium text-ink-primary">{filename}</span>
            <span className="shrink-0 rounded-md bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-ink-secondary tabular-nums">
              {lines.length} lines
            </span>
            {targetStart && targetEnd ? (
              <span className="shrink-0 font-medium text-brand-primary tabular-nums">
                Lines {targetStart}–{targetEnd}
              </span>
            ) : null}
          </div>
        }
      />
      <div
        ref={scrollRef}
        data-lenis-prevent="true"
        style={{ zoom, WebkitOverflowScrolling: "touch" }}
        className="min-h-0 flex-1 overflow-auto overscroll-contain py-2 font-mono text-xs"
      >
        {lines.map((entry) => {
          const isTarget =
            targetStart !== null &&
            targetEnd !== null &&
            entry.lineNum >= targetStart &&
            entry.lineNum <= targetEnd;
          const tokens = tokenizeCodeLine(entry.code);
          return (
            <div
              key={entry.lineNum}
              ref={entry.lineNum === targetStart ? firstHighlightedRef : undefined}
              data-testid={isTarget ? "highlighted-code-line" : undefined}
              className={`flex border-l-2 px-3 py-0.5 leading-5 ${
                isTarget
                  ? "border-brand-primary bg-brand-tint/60"
                  : "border-transparent hover:bg-surface-secondary"
              }`}
            >
              <span className="w-12 shrink-0 select-none pr-3 text-right text-ink-secondary tabular-nums">
                {entry.lineNum}
              </span>
              <span className="whitespace-pre text-ink-primary">
                {tokens.map((tok, idx) => (
                  <span
                    key={idx}
                    className={
                      tok.kind === "comment"
                        ? "text-slate-400 italic"
                        : tok.kind === "string"
                          ? "text-emerald-700"
                          : tok.kind === "keyword"
                            ? "font-semibold text-brand-primary"
                            : tok.kind === "number"
                              ? "text-amber-700"
                              : undefined
                    }
                  >
                    {tok.text}
                  </span>
                ))}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
