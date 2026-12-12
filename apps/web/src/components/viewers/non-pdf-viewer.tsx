"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DocumentExtractedUnit,
  DocumentPreviewResponse,
  SourceLocation,
} from "@virallens/shared";
import { ChevronLeft, ChevronRight, ShieldAlert } from "lucide-react";
import { getAuthToken } from "@/lib/api-client";
import { doesTextMatchHighlight, tokenizeCodeLine } from "./text-highlight";

function AuthenticatedImage({ src, alt }: { src: string; alt: string }) {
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
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [src]);

  if (failed) {
    return (
      <p className="text-xs text-status-error">
        Unable to load authenticated image preview. Verified OCR output is shown below.
      </p>
    );
  }
  if (!objectUrl) {
    return <div className="mx-auto h-48 w-full animate-pulse rounded bg-surface-secondary" />;
  }
  return (
    <img
      src={objectUrl}
      alt={alt}
      className="mx-auto max-h-96 rounded border border-line-subtle object-contain"
    />
  );
}

export interface NonPdfViewerProps {
  preview: DocumentPreviewResponse;
  contentUrl: string;
  targetLocation: SourceLocation | null;
  highlightExcerpt?: string | null;
}

function HighlightedText({ text }: { text: string; highlight?: string | null }) {
  return <span>{text}</span>;
}

export function NonPdfViewer({
  preview,
  contentUrl,
  targetLocation,
  highlightExcerpt,
}: NonPdfViewerProps) {
  const targetRef = useRef<HTMLDivElement | HTMLTableRowElement | null>(null);

  useEffect(() => {
    targetRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [preview.versionId, targetLocation, highlightExcerpt]);

  if (preview.formatCategory === "spreadsheet") {
    return (
      <SpreadsheetViewer
        units={preview.units}
        targetLocation={targetLocation}
        highlightExcerpt={highlightExcerpt}
      />
    );
  }

  if (preview.formatCategory === "presentation") {
    return (
      <PresentationViewer
        units={preview.units}
        targetLocation={targetLocation}
        highlightExcerpt={highlightExcerpt}
      />
    );
  }

  if (preview.formatCategory === "code") {
    return (
      <CodeViewer
        units={preview.units}
        targetLocation={targetLocation}
        filename={preview.originalFilename}
      />
    );
  }

  if (preview.formatCategory === "image") {
    const canImgRender = preview.detectedFormat !== "tiff";
    return (
      <div
        data-lenis-prevent="true"
        className="h-full space-y-4 overflow-auto overscroll-contain p-4"
      >
        <div className="rounded-md border border-line-subtle bg-surface-page p-3">
          {canImgRender ? (
            <AuthenticatedImage src={contentUrl} alt={preview.title} />
          ) : (
            <p className="text-xs text-ink-secondary">
              Browser native preview is unavailable for TIFF images. Verified OCR output is
              displayed below.
            </p>
          )}
        </div>
        <div className="space-y-3">
          {preview.units.map((u) => {
            const isTargetOcr =
              !targetLocation ||
              (targetLocation.kind === "ocr_image" &&
                (!targetLocation.pageNumber ||
                  u.sourceLocation.kind !== "ocr_image" ||
                  u.sourceLocation.pageNumber === targetLocation.pageNumber));
            return (
              <div
                key={u.id}
                ref={
                  isTargetOcr && targetLocation?.kind === "ocr_image"
                    ? (el) => {
                        if (el) targetRef.current = el;
                      }
                    : undefined
                }
                className="rounded-md border border-line-subtle bg-surface-page p-3.5"
              >
                <div className="flex items-center justify-between text-xs text-ink-secondary">
                  <span className="font-medium text-brand-primary">{u.sourceLabel}</span>
                  {u.sourceLocation.kind === "ocr_image" &&
                  u.sourceLocation.ocrConfidence !== undefined ? (
                    <span className="tabular-nums">
                      OCR confidence {Math.round(u.sourceLocation.ocrConfidence * 100)}%
                    </span>
                  ) : null}
                </div>
                <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed text-ink-primary">
                  <HighlightedText
                    text={u.content}
                    highlight={isTargetOcr ? highlightExcerpt : null}
                  />
                </pre>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Safe structured viewer for DOCX, DOC, ODT, RTF, TXT, Markdown, HTML, XML, JSON, Email
  const isUntrustedMarkup =
    preview.detectedFormat === "html" ||
    preview.detectedFormat === "xml" ||
    preview.formatCategory === "email";

  return (
    <div
      data-lenis-prevent="true"
      className="h-full space-y-3 overflow-auto overscroll-contain p-4"
    >
      {isUntrustedMarkup ? (
        <div className="flex items-center gap-2 rounded-md border border-line-subtle bg-surface-page px-3 py-2 text-xs text-ink-secondary">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-brand-primary" aria-hidden="true" />
          <span>
            Active scripts, iframes, macros, and raw HTML tags are stripped. Rendered strictly as
            sanitized structured text.
          </span>
        </div>
      ) : null}

      {preview.units.length === 0 ? (
        <p className="rounded-md border border-line-subtle bg-surface-page p-6 text-center text-xs text-ink-secondary">
          No extracted units available for preview yet.
        </p>
      ) : (
        preview.units.map((unit) => {
          const isMatchedUnit = doesUnitMatchLocation(unit, targetLocation, highlightExcerpt);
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
              className={`rounded-md border p-4 transition-colors ${
                isMatchedUnit
                  ? "border-brand-primary bg-brand-tint/40 ring-1 ring-brand-primary/30"
                  : "border-line-subtle bg-surface-page"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-brand-primary">{unit.sourceLabel}</span>
                {unit.sectionTitle ? (
                  <span className="text-ink-secondary">{unit.sectionTitle}</span>
                ) : null}
              </div>

              {unit.contentType === "table" && unit.tables.length > 0 ? (
                <div className="mt-2 space-y-3 overflow-x-auto">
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
                          <tr key={rIdx} className="bg-surface-page">
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="border border-line-subtle px-2.5 py-1.5 text-ink-primary"
                              >
                                <HighlightedText
                                  text={cell}
                                  highlight={isMatchedUnit ? highlightExcerpt : null}
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ))}
                </div>
              ) : (
                <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-ink-primary">
                  <HighlightedText
                    text={unit.content}
                    highlight={isMatchedUnit ? highlightExcerpt : null}
                  />
                </pre>
              )}
            </div>
          );
        })
      )}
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
  highlightExcerpt,
}: {
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
  highlightExcerpt?: string | null;
}) {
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

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line-subtle bg-surface-page px-3 py-2">
        {sheetNames.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => setActiveSheet(name)}
            data-testid={`sheet-tab-${name}`}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
              activeSheet === name
                ? "bg-brand-primary text-white"
                : "border border-line-subtle bg-surface-secondary text-ink-secondary hover:text-ink-primary"
            }`}
          >
            {name}
          </button>
        ))}
      </div>

      <div
        data-lenis-prevent="true"
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-4"
      >
        {sheetUnits.map((u) => {
          const table = u.tables[0];
          const baseRowStart =
            u.sourceLocation.kind === "sheet_row" ? u.sourceLocation.rowStart : 2;
          if (!table) {
            return (
              <pre key={u.id} className="whitespace-pre-wrap text-xs text-ink-primary">
                {u.content}
              </pre>
            );
          }
          return (
            <div
              key={u.id}
              className="mb-4 overflow-x-auto rounded-md border border-line-subtle bg-surface-page"
            >
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-line-subtle bg-surface-secondary">
                    <th className="w-14 border-r border-line-subtle px-2 py-2 font-medium text-ink-secondary">
                      Row
                    </th>
                    {table.headers.map((h, idx) => (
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
                  {table.rows.map((row, idx) => {
                    const absoluteRow = baseRowStart + idx;
                    const inTargetRange =
                      targetLocation?.kind === "sheet_row" &&
                      targetLocation.sheetName === activeSheet &&
                      absoluteRow >= targetLocation.rowStart &&
                      absoluteRow <= targetLocation.rowEnd;
                    return (
                      <tr
                        key={idx}
                        ref={
                          inTargetRange &&
                          targetLocation?.kind === "sheet_row" &&
                          absoluteRow === targetLocation.rowStart
                            ? highlightRowRef
                            : undefined
                        }
                        data-testid={inTargetRange ? "highlighted-sheet-row" : undefined}
                        className={
                          inTargetRange
                            ? "border-b border-blue-200 bg-brand-tint/60"
                            : "border-b border-line-subtle bg-surface-page"
                        }
                      >
                        <td className="border-r border-line-subtle px-2 py-1.5 font-medium text-ink-secondary">
                          {absoluteRow}
                        </td>
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="border-r border-line-subtle px-3 py-1.5 text-ink-primary"
                          >
                            <HighlightedText
                              text={cell}
                              highlight={inTargetRange ? highlightExcerpt : null}
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PresentationViewer({
  units,
  targetLocation,
  highlightExcerpt,
}: {
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
  highlightExcerpt?: string | null;
}) {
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
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line-subtle bg-surface-page px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentIdx <= 0}
            onClick={() => setActiveSlideNumber(slides[currentIdx - 1]!.slideNumber)}
            aria-label="Previous slide"
            className="rounded-md border border-line-subtle p-1.5 text-ink-primary hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span data-testid="slide-indicator" className="px-2 text-xs font-medium tabular-nums">
            Slide {current?.slideNumber ?? 1} of {Math.max(1, slides.length)}
          </span>
          <button
            type="button"
            disabled={currentIdx >= slides.length - 1}
            onClick={() => setActiveSlideNumber(slides[currentIdx + 1]!.slideNumber)}
            aria-label="Next slide"
            className="rounded-md border border-line-subtle p-1.5 text-ink-primary hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        data-lenis-prevent="true"
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-6"
      >
        {current ? (
          <div className="mx-auto max-w-2xl rounded-lg border border-line-subtle bg-surface-page p-6 shadow-sm">
            <div className="border-b border-line-subtle pb-3">
              <span className="text-[11px] font-medium uppercase tracking-wider text-brand-primary tabular-nums">
                Slide {current.slideNumber}
              </span>
              <h3 className="mt-1 text-base font-semibold text-ink-primary">
                {current.slideTitle}
              </h3>
            </div>
            <pre className="mt-4 whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink-primary">
              <HighlightedText
                text={current.unit.content}
                highlight={
                  !targetLocation ||
                  (targetLocation.kind === "slide" && current.slideNumber === targetSlideNum)
                    ? highlightExcerpt
                    : null
                }
              />
            </pre>
          </div>
        ) : (
          <p className="text-center text-xs text-ink-secondary">No slides extracted.</p>
        )}
      </div>
    </div>
  );
}

function CodeViewer({
  units,
  targetLocation,
  filename,
}: {
  units: readonly DocumentExtractedUnit[];
  targetLocation: SourceLocation | null;
  filename: string;
}) {
  const firstHighlightedRef = useRef<HTMLDivElement | null>(null);

  const lines = useMemo(() => {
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
  }, [units]);

  const targetStart = targetLocation?.kind === "code_lines" ? targetLocation.lineStart : null;
  const targetEnd = targetLocation?.kind === "code_lines" ? targetLocation.lineEnd : null;

  useEffect(() => {
    firstHighlightedRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [targetStart, targetEnd]);

  return (
    <div className="flex h-full flex-col bg-surface-page">
      <div className="flex items-center justify-between border-b border-line-subtle px-3 py-2 text-xs">
        <span className="font-mono font-medium text-ink-primary">{filename}</span>
        {targetStart && targetEnd ? (
          <span className="font-medium text-brand-primary tabular-nums">
            Highlighted lines {targetStart}–{targetEnd}
          </span>
        ) : null}
      </div>
      <div
        data-lenis-prevent="true"
        className="min-h-0 flex-1 overflow-auto overscroll-contain font-mono text-xs"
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
