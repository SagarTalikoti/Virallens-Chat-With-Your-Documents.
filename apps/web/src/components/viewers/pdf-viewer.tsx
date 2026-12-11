"use client";

import { useEffect, useRef, useState } from "react";
import type { DocumentExtractedUnit } from "@virallens/shared";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut } from "lucide-react";
import { getAuthToken } from "@/lib/api-client";
import {
  computePdfHighlightRects,
  splitTextByHighlight,
  type PdfHighlightRectPct,
  type PositionedPdfTextItem,
} from "./text-highlight";

export interface PdfViewerProps {
  contentUrl: string;
  documentTitle: string;
  targetPage: number;
  highlightExcerpt?: string | null;
  units: readonly DocumentExtractedUnit[];
}

export function PdfViewer({
  contentUrl,
  documentTitle,
  targetPage,
  highlightExcerpt,
  units,
}: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(Math.max(1, targetPage));
  const [numPages, setNumPages] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1.1);
  const [loadingDoc, setLoadingDoc] = useState<boolean>(true);
  const [renderingPage, setRenderingPage] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [highlightRects, setHighlightRects] = useState<PdfHighlightRectPct[]>([]);
  const [pageHasNoTextLayer, setPageHasNoTextLayer] = useState<boolean>(false);
  const [showExtractedPanel, setShowExtractedPanel] = useState<boolean>(false);

  // Sync page when user clicks a new citation
  useEffect(() => {
    setPageNumber(Math.max(1, targetPage));
  }, [targetPage, contentUrl]);

  // Load and cache the PDF document instance once per contentUrl so pagination/zoom never re-downloads it
  useEffect(() => {
    let cancelled = false;
    let cleanupTask: (() => Promise<void>) | null = null;

    async function loadPdfDocument() {
      setPdfDoc(null);
      setLoadingDoc(true);
      setPdfError(null);
      setHighlightRects([]);
      setPageHasNoTextLayer(false);

      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const token = await getAuthToken();
        const loadingTask = pdfjs.getDocument({
          url: contentUrl,
          withCredentials: true,
          httpHeaders: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        cleanupTask = () => loadingTask.destroy();

        const loadedDoc = await loadingTask.promise;
        if (cancelled) return;

        setNumPages(loadedDoc.numPages);
        setPageNumber((prev) => Math.min(Math.max(1, prev), loadedDoc.numPages));
        setPdfDoc(loadedDoc);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : "Unable to load PDF document.";
        if (!/cancel|destroy/i.test(msg)) {
          setPdfError(msg);
        }
      } finally {
        if (!cancelled) {
          setLoadingDoc(false);
        }
      }
    }

    void loadPdfDocument();

    return () => {
      cancelled = true;
      if (cleanupTask) void cleanupTask().catch(() => undefined);
    };
  }, [contentUrl]);

  // Render active page and compute citation text highlights from the cached PDFDocumentProxy
  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    let activeRenderCancel: (() => void) | null = null;

    async function renderPage() {
      if (!pdfDoc) return;
      setRenderingPage(true);
      setHighlightRects([]);
      setPageHasNoTextLayer(false);

      try {
        const safePage = Math.min(Math.max(1, pageNumber), pdfDoc.numPages);
        if (safePage !== pageNumber) {
          setPageNumber(safePage);
        }

        const page = await pdfDoc.getPage(safePage);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext("2d");
        if (!context) return;

        const baseViewport = page.getViewport({ scale: zoom });
        const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        canvas.width = Math.floor(baseViewport.width * dpr);
        canvas.height = Math.floor(baseViewport.height * dpr);
        canvas.style.width = `${Math.floor(baseViewport.width)}px`;
        canvas.style.height = `${Math.floor(baseViewport.height)}px`;

        const renderTask = page.render({
          canvas,
          canvasContext: context,
          viewport: baseViewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        activeRenderCancel = () => renderTask.cancel();
        await renderTask.promise;
        if (cancelled) return;

        const textContent = await page.getTextContent();
        if (cancelled) return;

        const items: PositionedPdfTextItem[] = [];
        for (const rawItem of textContent.items) {
          if (typeof rawItem === "object" && rawItem !== null && "str" in rawItem) {
            const typed = rawItem as {
              str?: unknown;
              transform?: unknown;
              width?: unknown;
              height?: unknown;
            };
            if (typeof typed.str === "string" && Array.isArray(typed.transform)) {
              items.push({
                str: typed.str,
                transform: typed.transform.map((v) => Number(v) || 0),
                width: Number(typed.width) || 0,
                height: Number(typed.height) || 0,
              });
            }
          }
        }

        setPageHasNoTextLayer(items.every((i) => i.str.trim().length === 0));

        if (safePage === targetPage && highlightExcerpt) {
          const rects = computePdfHighlightRects(
            items,
            baseViewport.width,
            baseViewport.height,
            (x, y) => baseViewport.convertToViewportPoint(x, y) as [number, number],
            highlightExcerpt
          );
          setHighlightRects(rects);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : "Unable to render PDF document.";
        if (!/cancel/i.test(msg)) {
          setPdfError(msg);
        }
      } finally {
        if (!cancelled) {
          setRenderingPage(false);
        }
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      if (activeRenderCancel) activeRenderCancel();
    };
  }, [pdfDoc, pageNumber, zoom, targetPage, highlightExcerpt]);

  const currentPageUnit =
    units.find(
      (u) => u.sourceLocation.kind === "page" && u.sourceLocation.pageNumber === pageNumber
    ) ??
    units.find(
      (u) => u.sourceLocation.kind === "ocr_image" && u.sourceLocation.pageNumber === pageNumber
    );

  return (
    <div className="flex h-full flex-col bg-surface-secondary">
      {/* PDF Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle bg-surface-page px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            disabled={pageNumber <= 1 || loadingDoc}
            aria-label="Previous PDF page"
            className="rounded-md border border-line-subtle p-1.5 text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span
            data-testid="pdf-page-indicator"
            data-ready={loadingDoc || renderingPage ? "false" : "true"}
            className="px-2 text-xs font-medium text-ink-primary tabular-nums"
          >
            Page {pageNumber} of {numPages}
          </span>
          <button
            type="button"
            onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
            disabled={pageNumber >= numPages || loadingDoc}
            aria-label="Next PDF page"
            className="rounded-md border border-line-subtle p-1.5 text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          {targetPage !== pageNumber && targetPage >= 1 && targetPage <= numPages ? (
            <button
              type="button"
              onClick={() => setPageNumber(targetPage)}
              className="ml-1 rounded-md bg-brand-tint px-2 py-1 text-xs font-medium text-brand-primary hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              Jump to cited p. {targetPage}
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowExtractedPanel((v) => !v)}
            className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
              showExtractedPanel
                ? "border-brand-primary bg-brand-tint text-brand-primary"
                : "border-line-subtle bg-surface-page text-ink-secondary hover:text-ink-primary"
            }`}
          >
            {showExtractedPanel ? "Hide Text" : "Extracted Text"}
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.2).toFixed(2))))}
            aria-label="Zoom out"
            className="rounded-md border border-line-subtle p-1.5 text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </button>
          <span
            data-testid="pdf-zoom-indicator"
            className="w-12 text-center text-xs font-medium text-ink-secondary tabular-nums"
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.2).toFixed(2))))}
            aria-label="Zoom in"
            className="rounded-md border border-line-subtle p-1.5 text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Honest highlighting / scanned PDF status note */}
      {pageHasNoTextLayer ? (
        <div className="flex items-center gap-2 border-b border-line-subtle bg-amber-50 px-3 py-1.5 text-xs text-status-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Scanned PDF page (no embedded text coordinates). Displaying visual page without
            fabricated highlight boxes.
          </span>
        </div>
      ) : highlightExcerpt &&
        pageNumber === targetPage &&
        highlightRects.length === 0 &&
        !loadingDoc ? (
        <div className="border-b border-line-subtle bg-brand-tint px-3 py-1.5 text-xs text-brand-primary">
          Exact span coordinates unavailable on Page {pageNumber}; see the verified cited excerpt
          above.
        </div>
      ) : null}

      {/* Main canvas area + optional extracted passage drawer */}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4">
        {pdfError ? (
          <div className="mx-auto my-8 max-w-md rounded-md border border-red-200 bg-red-50 p-4 text-xs text-status-error">
            <p className="font-medium">Unable to render PDF binary preview</p>
            <p className="mt-1">{pdfError}</p>
            {currentPageUnit ? (
              <div className="mt-3 rounded border border-line-subtle bg-surface-page p-3 text-ink-primary">
                <p className="text-[11px] font-medium text-ink-secondary">
                  Fallback extracted text ({currentPageUnit.sourceLabel}):
                </p>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                  {currentPageUnit.content}
                </p>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="relative mx-auto inline-block rounded border border-line-subtle bg-surface-page shadow-sm">
            {(loadingDoc || renderingPage) && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/75">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-ink-secondary">
                  <Loader2 className="h-4 w-4 animate-spin text-brand-primary" aria-hidden="true" />
                  Rendering {documentTitle} (p. {pageNumber})...
                </span>
              </div>
            )}
            <canvas ref={canvasRef} aria-label={`${documentTitle} page ${pageNumber}`} />
            {/* Highlight overlay layer aligned strictly over matching PDF text items */}
            <div className="pointer-events-none absolute inset-0 z-10">
              {highlightRects.map((rect, idx) => (
                <mark
                  key={idx}
                  data-testid="pdf-highlight-box"
                  className="absolute rounded-sm bg-blue-500/25 ring-1 ring-brand-primary/60"
                  style={{
                    left: `${rect.leftPct}%`,
                    top: `${rect.topPct}%`,
                    width: `${rect.widthPct}%`,
                    height: `${rect.heightPct}%`,
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {showExtractedPanel && currentPageUnit ? (
          <div className="mt-4 rounded-md border border-line-subtle bg-surface-page p-3.5">
            <p className="text-xs font-semibold text-ink-primary">
              Extracted text · {currentPageUnit.sourceLabel}
            </p>
            <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-ink-primary">
              {splitTextByHighlight(currentPageUnit.content, highlightExcerpt).map((seg, i) =>
                seg.highlighted ? (
                  <mark
                    key={i}
                    className="rounded bg-brand-tint px-0.5 font-medium text-brand-primary"
                  >
                    {seg.text}
                  </mark>
                ) : (
                  <span key={i}>{seg.text}</span>
                )
              )}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
