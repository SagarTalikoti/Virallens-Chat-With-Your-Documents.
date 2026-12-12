"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentExtractedUnit } from "@virallens/shared";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  GalleryVertical,
  Loader2,
  PanelLeft,
  Square,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type * as PdfJsModule from "pdfjs-dist";
import { getAuthToken, fetchPdfBinaryCached } from "@/lib/api-client";
import { DocumentViewerSkeleton } from "@/components/page-skeletons";

let cachedPdfjsPromise: Promise<typeof PdfJsModule> | null = null;
function getPdfJsModule(): Promise<typeof PdfJsModule> {
  if (!cachedPdfjsPromise) {
    cachedPdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return pdfjs;
    });
  }
  return cachedPdfjsPromise;
}

export interface PdfViewerProps {
  contentUrl: string;
  documentTitle: string;
  targetPage: number;
  highlightExcerpt?: string | null;
  units: readonly DocumentExtractedUnit[];
}

type PdfViewMode = "vertical" | "slide";

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  documentTitle,
  isSlideMode,
  eager,
  registerPageElement,
  onPageRendered,
  onTextLayerStatus,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  documentTitle: string;
  isSlideMode: boolean;
  eager: boolean;
  registerPageElement: (pageNum: number, el: HTMLDivElement | null) => void;
  onPageRendered: (pageNum: number) => void;
  onTextLayerStatus: (pageNum: number, hasText: boolean) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [shouldRender, setShouldRender] = useState(isSlideMode || eager);

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      wrapperRef.current = node;
      registerPageElement(pageNumber, node);
    },
    [pageNumber, registerPageElement]
  );

  useEffect(() => {
    if (isSlideMode || eager) {
      setShouldRender(true);
      return;
    }
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setShouldRender(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldRender(true);
          io.disconnect();
        }
      },
      { rootMargin: "650px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [isSlideMode, eager]);

  useEffect(() => {
    if (!shouldRender) return;
    let cancelled = false;
    let cancelRender: (() => void) | null = null;

    async function drawPage() {
      setRendering(true);
      setPageError(null);
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext("2d");
        if (!context) return;

        const viewport = page.getViewport({ scale });
        const dpr =
          typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 1.75) : 1;
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const renderTask = page.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        cancelRender = () => renderTask.cancel();
        await renderTask.promise;
        if (cancelled) return;

        const textContent = await page.getTextContent();
        if (cancelled) return;
        const hasText = textContent.items.some(
          (item) =>
            typeof item === "object" &&
            item !== null &&
            "str" in item &&
            typeof (item as { str?: unknown }).str === "string" &&
            (item as { str: string }).str.trim().length > 0
        );
        onTextLayerStatus(pageNumber, hasText);
        onPageRendered(pageNumber);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : "Unable to render PDF page.";
        if (!/cancel/i.test(msg)) {
          setPageError(msg);
        }
      } finally {
        if (!cancelled) {
          setRendering(false);
        }
      }
    }

    void drawPage();

    return () => {
      cancelled = true;
      if (cancelRender) cancelRender();
    };
  }, [shouldRender, pdfDoc, pageNumber, scale, onPageRendered, onTextLayerStatus]);

  return (
    <div
      ref={setRef}
      data-page-number={pageNumber}
      data-testid={`pdf-page-container-${pageNumber}`}
      className={`relative mx-auto w-fit rounded-lg border border-line-subtle/90 bg-surface-page shadow-[0_3px_14px_rgba(15,23,42,0.07)] ${
        isSlideMode ? "" : "scroll-mt-4"
      }`}
    >
      {rendering ? (
        <div className="flex min-h-[380px] w-full min-w-[260px] flex-col justify-between bg-white p-6 sm:min-w-[440px]">
          <div className="space-y-3">
            <div className="h-4 w-1/2 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-full animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-11/12 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-surface-secondary" />
          </div>
          <div className="my-6 h-32 w-full animate-pulse rounded-lg bg-surface-secondary/75" />
          <div className="flex items-center justify-center gap-2 text-xs text-ink-secondary">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-primary" aria-hidden="true" />
            <span>Rendering page {pageNumber}...</span>
          </div>
        </div>
      ) : null}
      {pageError ? (
        <div className="p-4 text-xs text-status-error">{pageError}</div>
      ) : (
        <canvas
          ref={canvasRef}
          aria-label={`${documentTitle} page ${pageNumber}`}
          className="block max-w-none"
        />
      )}
    </div>
  );
}

export function PdfViewer({ contentUrl, documentTitle, targetPage, units }: PdfViewerProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const programmaticScrollLockUntil = useRef<number>(0);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(Math.max(1, targetPage));
  const pageNumberRef = useRef<number>(pageNumber);
  pageNumberRef.current = pageNumber;
  const [numPages, setNumPages] = useState<number>(1);
  const [viewMode, setViewMode] = useState<PdfViewMode>("vertical");
  const [showPageRail, setShowPageRail] = useState<boolean>(false);
  const [fitMode, setFitMode] = useState<"auto" | "manual">("auto");
  const [manualZoom, setManualZoom] = useState<number>(1.0);
  const [autoFitScale, setAutoFitScale] = useState<number>(1.0);
  const [basePageWidth, setBasePageWidth] = useState<number>(612);
  const fitModeRef = useRef(fitMode);
  const autoFitScaleRef = useRef(autoFitScale);
  fitModeRef.current = fitMode;
  autoFitScaleRef.current = autoFitScale;

  const [loadingDoc, setLoadingDoc] = useState<boolean>(true);
  const [renderedPages, setRenderedPages] = useState<Set<number>>(() => new Set());
  const [textLayerByPage, setTextLayerByPage] = useState<Record<number, boolean>>({});
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [showExtractedPanel, setShowExtractedPanel] = useState<boolean>(false);

  const effectiveScale = fitMode === "auto" ? autoFitScale : manualZoom;

  const registerPageElement = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(pageNum, el);
    } else {
      pageElementsRef.current.delete(pageNum);
    }
  }, []);

  const handlePageRendered = useCallback((pageNum: number) => {
    setRenderedPages((prev) => {
      if (prev.has(pageNum)) return prev;
      const next = new Set(prev);
      next.add(pageNum);
      return next;
    });
  }, []);

  const handleTextLayerStatus = useCallback((pageNum: number, hasText: boolean) => {
    setTextLayerByPage((prev) =>
      prev[pageNum] === hasText ? prev : { ...prev, [pageNum]: hasText }
    );
  }, []);

  const navigateToPage = useCallback(
    (nextPage: number, smooth = true) => {
      const clamped = Math.min(Math.max(1, nextPage), Math.max(1, numPages));
      setPageNumber(clamped);
      if (viewMode === "vertical") {
        const targetEl = pageElementsRef.current.get(clamped);
        if (targetEl) {
          programmaticScrollLockUntil.current = Date.now() + 650;
          targetEl.scrollIntoView({
            behavior: smooth ? "smooth" : "auto",
            block: "start",
          });
        }
      }
    },
    [numPages, viewMode]
  );

  // Sync page when a citation/target page changes
  useEffect(() => {
    if (!pdfDoc) {
      setPageNumber(Math.max(1, targetPage));
      return;
    }
    navigateToPage(targetPage, true);
  }, [targetPage, contentUrl, pdfDoc, navigateToPage]);

  // Measure viewer container width cleanly for crisp Auto Fit scaling
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const updateFitScale = () => {
      const railOffset = showPageRail ? 88 : 0;
      const availWidth = Math.max(240, container.clientWidth - railOffset - 36);
      const nextScale = Math.min(1.6, Math.max(0.55, availWidth / Math.max(200, basePageWidth)));
      setAutoFitScale(Number(nextScale.toFixed(2)));
    };

    updateFitScale();
    const observer = new ResizeObserver(updateFitScale);
    observer.observe(container);
    return () => observer.disconnect();
  }, [basePageWidth, showPageRail]);

  // Isolate Ctrl/Cmd+Wheel and trackpad pinch zoom strictly to the PDF viewer, not the website
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        const delta = event.deltaY < 0 ? 0.12 : -0.12;
        setFitMode("manual");
        setManualZoom((prev) => {
          const base = fitModeRef.current === "auto" ? autoFitScaleRef.current : prev;
          return Math.min(2.6, Math.max(0.5, Number((base + delta).toFixed(2))));
        });
      }
    };

    const handleGesture = (event: Event) => {
      event.preventDefault();
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    container.addEventListener("gesturestart", handleGesture, { passive: false });
    container.addEventListener("gesturechange", handleGesture, { passive: false });
    return () => {
      container.removeEventListener("wheel", handleWheel);
      container.removeEventListener("gesturestart", handleGesture);
      container.removeEventListener("gesturechange", handleGesture);
    };
  }, []);

  // Load and cache PDFDocumentProxy per contentUrl
  useEffect(() => {
    let cancelled = false;
    let cleanupTask: (() => Promise<void>) | null = null;

    async function loadPdfDocument() {
      setPdfDoc(null);
      setLoadingDoc(true);
      setPdfError(null);
      setRenderedPages(new Set());
      setTextLayerByPage({});

      try {
        const [pdfjs, pdfBytes] = await Promise.all([
          getPdfJsModule(),
          fetchPdfBinaryCached(contentUrl).catch(() => null),
        ]);
        if (cancelled) return;

        let loadingTask;
        if (pdfBytes) {
          loadingTask = pdfjs.getDocument({ data: pdfBytes });
        } else {
          const token = await getAuthToken();
          loadingTask = pdfjs.getDocument({
            url: contentUrl,
            withCredentials: true,
            httpHeaders: token ? { Authorization: `Bearer ${token}` } : undefined,
          });
        }
        cleanupTask = () => loadingTask.destroy();

        const loadedDoc = await loadingTask.promise;
        if (cancelled) return;

        const firstPage = await loadedDoc.getPage(1);
        if (cancelled) return;
        const unitViewport = firstPage.getViewport({ scale: 1 });
        setBasePageWidth(Math.max(200, unitViewport.width));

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

  // Track visible page dynamically while scrolling vertically
  useEffect(() => {
    if (viewMode !== "vertical" || !pdfDoc || numPages <= 1) return;
    const container = scrollContainerRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < programmaticScrollLockUntil.current) return;
        for (const entry of entries) {
          const pNum = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (pNum >= 1) {
            ratios.set(pNum, entry.isIntersecting ? entry.intersectionRatio : 0);
          }
        }
        let bestPage = pageNumberRef.current;
        let bestRatio = 0;
        for (const [pNum, ratio] of ratios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = pNum;
          }
        }
        if (bestRatio > 0.15 && bestPage !== pageNumberRef.current) {
          setPageNumber(bestPage);
        }
      },
      {
        root: container,
        threshold: [0.15, 0.4, 0.65, 0.85],
      }
    );

    for (const el of pageElementsRef.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [viewMode, pdfDoc, numPages, renderedPages.size]);

  const currentPageUnit =
    units.find(
      (u) => u.sourceLocation.kind === "page" && u.sourceLocation.pageNumber === pageNumber
    ) ??
    units.find(
      (u) => u.sourceLocation.kind === "ocr_image" && u.sourceLocation.pageNumber === pageNumber
    );

  const currentPageHasNoText = textLayerByPage[pageNumber] === false;
  const pageIndices = Array.from({ length: numPages }, (_, i) => i + 1);
  const isCurrentPageReady = !loadingDoc && renderedPages.has(pageNumber);

  return (
    <div className="flex h-full flex-col bg-surface-shell">
      {/* Compact Single-Row PDF Toolbar */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto border-b border-line-subtle bg-surface-page px-3 py-1.5">
        <div className="flex shrink-0 items-center gap-1">
          {numPages > 1 ? (
            <button
              type="button"
              onClick={() => setShowPageRail((v) => !v)}
              aria-label="Toggle page sidebar"
              title="Toggle page list"
              className={`rounded-lg border p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
                showPageRail
                  ? "border-brand-primary bg-brand-tint text-brand-primary"
                  : "border-line-subtle text-ink-secondary hover:bg-surface-secondary hover:text-ink-primary"
              }`}
            >
              <PanelLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => navigateToPage(pageNumber - 1)}
            disabled={pageNumber <= 1 || loadingDoc}
            aria-label="Previous PDF page"
            className="rounded-lg border border-line-subtle p-1 text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span
            data-testid="pdf-page-indicator"
            data-ready={isCurrentPageReady ? "true" : "false"}
            className="px-1.5 text-[11px] font-medium whitespace-nowrap text-ink-primary tabular-nums"
          >
            {pageNumber} / {numPages}
          </span>
          <button
            type="button"
            onClick={() => navigateToPage(pageNumber + 1)}
            disabled={pageNumber >= numPages || loadingDoc}
            aria-label="Next PDF page"
            className="rounded-lg border border-line-subtle p-1 text-ink-primary transition-colors hover:bg-surface-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {/* Vertical Scroll + Single Slide Mode Toggle */}
          <div
            role="group"
            aria-label="PDF view mode"
            className="ml-1 inline-flex items-center rounded-lg border border-line-subtle bg-surface-secondary p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode("vertical")}
              aria-pressed={viewMode === "vertical"}
              title="Continuous vertical scroll"
              data-testid="pdf-mode-vertical"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-all ${
                viewMode === "vertical"
                  ? "bg-white text-brand-primary shadow-2xs"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <GalleryVertical className="h-3 w-3" aria-hidden="true" />
              <span>Vertical</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("slide")}
              aria-pressed={viewMode === "slide"}
              title="Single-page slide view"
              data-testid="pdf-mode-slide"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-all ${
                viewMode === "slide"
                  ? "bg-white text-brand-primary shadow-2xs"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              <span>Slide</span>
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowExtractedPanel((v) => !v)}
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
              showExtractedPanel
                ? "border-brand-primary bg-brand-tint text-brand-primary"
                : "border-line-subtle bg-surface-page text-ink-secondary hover:bg-surface-secondary hover:text-ink-primary"
            }`}
          >
            {showExtractedPanel ? "Hide Text" : "Text"}
          </button>
          <button
            type="button"
            onClick={() => {
              setFitMode("manual");
              setManualZoom(Math.max(0.6, Number((effectiveScale - 0.15).toFixed(2))));
            }}
            aria-label="Zoom out"
            className="rounded-lg border border-line-subtle p-1 text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setFitMode("auto")}
            title="Reset to Auto Fit width"
            data-testid="pdf-zoom-indicator"
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium whitespace-nowrap tabular-nums transition-colors ${
              fitMode === "auto"
                ? "border-brand-primary/30 bg-brand-tint/70 text-brand-primary"
                : "border-line-subtle bg-surface-page text-ink-secondary hover:text-ink-primary"
            }`}
          >
            {fitMode === "auto"
              ? `Fit (${Math.round(effectiveScale * 100)}%)`
              : `${Math.round(effectiveScale * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => {
              setFitMode("manual");
              setManualZoom(Math.min(2.2, Number((effectiveScale + 0.15).toFixed(2))));
            }}
            aria-label="Zoom in"
            className="rounded-lg border border-line-subtle p-1 text-ink-primary transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {currentPageHasNoText ? (
        <div className="flex items-center gap-2 border-b border-line-subtle bg-amber-50 px-3 py-1.5 text-xs text-status-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Scanned PDF page (no embedded text coordinates). Displaying rendered page.</span>
        </div>
      ) : null}

      {/* Main Content Area: Optional Quick Page Strip + Vertical/Slide Pages */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showPageRail && numPages > 1 ? (
          <nav
            aria-label="PDF pages"
            data-lenis-prevent="true"
            className="w-20 shrink-0 space-y-1.5 overflow-y-auto overscroll-contain border-r border-line-subtle bg-surface-page p-2"
          >
            {pageIndices.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => navigateToPage(p)}
                className={`flex w-full items-center justify-center rounded-lg border py-2 text-xs font-medium tabular-nums transition-all ${
                  pageNumber === p
                    ? "border-brand-primary bg-brand-tint text-brand-primary shadow-2xs"
                    : "border-line-subtle bg-surface-secondary/70 text-ink-secondary hover:bg-white hover:text-ink-primary"
                }`}
              >
                P. {p}
              </button>
            ))}
          </nav>
        ) : null}

        <div
          ref={scrollContainerRef}
          data-lenis-prevent="true"
          style={{ touchAction: "pan-x pan-y" }}
          className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-4"
        >
          {pdfError ? (
            <div className="mx-auto my-8 max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-status-error">
              <p className="font-medium">Unable to render PDF binary preview</p>
              <p className="mt-1">{pdfError}</p>
              {currentPageUnit ? (
                <div className="mt-3 rounded-lg border border-line-subtle bg-surface-page p-3 text-ink-primary">
                  <p className="text-[11px] font-medium text-ink-secondary">
                    Fallback extracted text ({currentPageUnit.sourceLabel}):
                  </p>
                  <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                    {currentPageUnit.content}
                  </p>
                </div>
              ) : null}
            </div>
          ) : loadingDoc || !pdfDoc ? (
            <DocumentViewerSkeleton />
          ) : viewMode === "vertical" ? (
            <div className="space-y-4">
              {pageIndices.map((p) => (
                <PdfPageCanvas
                  key={`${contentUrl}-${p}`}
                  pdfDoc={pdfDoc}
                  pageNumber={p}
                  scale={effectiveScale}
                  documentTitle={documentTitle}
                  isSlideMode={false}
                  eager={Math.abs(p - pageNumber) <= 1}
                  registerPageElement={registerPageElement}
                  onPageRendered={handlePageRendered}
                  onTextLayerStatus={handleTextLayerStatus}
                />
              ))}
            </div>
          ) : (
            <PdfPageCanvas
              key={`${contentUrl}-slide-${pageNumber}`}
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              scale={effectiveScale}
              documentTitle={documentTitle}
              isSlideMode
              eager
              registerPageElement={registerPageElement}
              onPageRendered={handlePageRendered}
              onTextLayerStatus={handleTextLayerStatus}
            />
          )}

          {showExtractedPanel && currentPageUnit ? (
            <div className="mt-4 rounded-xl border border-line-subtle bg-surface-page p-3.5 shadow-2xs">
              <p className="text-xs font-semibold text-ink-primary">
                Extracted text · {currentPageUnit.sourceLabel}
              </p>
              <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-ink-primary">
                {currentPageUnit.content}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
