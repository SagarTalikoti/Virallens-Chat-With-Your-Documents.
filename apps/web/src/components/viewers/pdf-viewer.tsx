"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DocumentExtractedUnit } from "@virallens/shared";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ChevronLeft, ChevronRight, PanelLeft, ZoomIn, ZoomOut } from "lucide-react";
import type * as PdfJsModule from "pdfjs-dist";
import { getAuthToken, fetchPdfBinaryCached } from "@/lib/api-client";
import { DocumentViewerSkeleton } from "@/components/page-skeletons";
import { computePdfHighlightRects, type PdfHighlightRectPct } from "./text-highlight";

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
  navigationTrigger?: number;
  units: readonly DocumentExtractedUnit[];
  onLoadingStateChange?: (loading: boolean) => void;
}

function PdfPageThumbnail({
  pdfDoc,
  pageNumber,
  active,
  railRootRef,
  defaultAspect,
  onSelect,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  railRootRef: React.RefObject<HTMLElement | null>;
  defaultAspect: number;
  onSelect: (page: number) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 10);
  const [rendered, setRendered] = useState(false);
  const [aspect, setAspect] = useState(defaultAspect);

  useEffect(() => {
    if (shouldRender) return;
    const el = buttonRef.current;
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
      { root: railRootRef.current, rootMargin: "320px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shouldRender, railRootRef]);

  useEffect(() => {
    if (active && buttonRef.current) {
      buttonRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [active]);

  useEffect(() => {
    if (!shouldRender) return;
    let cancelled = false;
    let cancelRender: (() => void) | null = null;

    async function drawThumb() {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        setAspect(baseViewport.height / Math.max(1, baseViewport.width));

        const targetCssWidth = 64;
        const scale = (targetCssWidth * 2) / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext("2d");
        if (!context) return;

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));

        const task = page.render({
          canvas,
          canvasContext: context,
          viewport,
        });
        cancelRender = () => task.cancel();
        await task.promise;
        if (!cancelled) {
          setRendered(true);
        }
      } catch {
        // Non-fatal thumbnail error
      }
    }

    void drawThumb();
    return () => {
      cancelled = true;
      if (cancelRender) cancelRender();
    };
  }, [shouldRender, pdfDoc, pageNumber]);

  const thumbHeight = Math.round(64 * aspect);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={`Jump to page ${pageNumber}`}
      aria-current={active ? "page" : undefined}
      className="group flex w-full flex-col items-center gap-1.5 focus-visible:outline-none"
    >
      <span
        className={`block transition-all duration-150 ${
          active
            ? "rounded-[9px] bg-[#D6D8E0] p-[5px] shadow-[0_2px_8px_rgba(15,23,42,0.08)]"
            : "rounded-[5px] border border-[#E2E5EE] bg-white shadow-[0_2px_6px_rgba(15,23,42,0.06)] group-hover:border-[#BFC6D9] group-hover:shadow-sm"
        }`}
      >
        <span
          className="relative block overflow-hidden rounded-[3px] bg-white"
          style={{ width: 64, height: thumbHeight }}
        >
          {!rendered ? <span className="absolute inset-0 animate-pulse bg-[#F4F5F9]" /> : null}
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className={`block h-full w-full transition-opacity duration-150 ${
              rendered ? "opacity-100" : "opacity-0"
            }`}
          />
        </span>
      </span>

      <span
        className={`inline-flex min-w-[20px] items-center justify-center tabular-nums transition-colors ${
          active
            ? "h-[21px] rounded-[4px] bg-[#5E3DF5] px-1.5 text-[11px] font-semibold text-white shadow-[0_2px_6px_rgba(94,61,245,0.28)]"
            : "text-[11px] font-medium text-[#64748B] group-hover:text-ink-primary"
        }`}
      >
        {pageNumber}
      </span>
    </button>
  );
}

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  visualScale,
  committedScale,
  defaultWidth,
  defaultHeight,
  documentTitle,
  eager,
  highlightExcerpt,
  registerPageElement,
  onPageRendered,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  visualScale: number;
  committedScale: number;
  defaultWidth: number;
  defaultHeight: number;
  documentTitle: string;
  eager: boolean;
  highlightExcerpt?: string | null;
  registerPageElement: (pageNum: number, el: HTMLDivElement | null) => void;
  onPageRendered: (pageNum: number) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintedScaleRef = useRef<number>(0);

  const [hasPaintedOnce, setHasPaintedOnce] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [shouldRender, setShouldRender] = useState(eager);
  const [highlightRects, setHighlightRects] = useState<PdfHighlightRectPct[]>([]);
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
    width: defaultWidth,
    height: defaultHeight,
  });

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      wrapperRef.current = node;
      registerPageElement(pageNumber, node);
    },
    [pageNumber, registerPageElement]
  );

  useEffect(() => {
    if (eager) {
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
      { rootMargin: "750px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [eager]);

  useEffect(() => {
    if (!shouldRender) return;
    if (Math.abs(committedScale - paintedScaleRef.current) < 0.015 && hasPaintedOnce) {
      return;
    }

    let cancelled = false;
    let cancelRender: (() => void) | null = null;

    async function drawPage() {
      setPageError(null);
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        setPageDims((prev) =>
          Math.abs(prev.width - baseViewport.width) < 0.5 &&
          Math.abs(prev.height - baseViewport.height) < 0.5
            ? prev
            : { width: baseViewport.width, height: baseViewport.height }
        );

        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext("2d");
        if (!context) return;

        const viewport = page.getViewport({ scale: committedScale });
        const dpr =
          typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 1.75) : 1;
        const targetWidth = Math.max(1, Math.floor(viewport.width * dpr));
        const targetHeight = Math.max(1, Math.floor(viewport.height * dpr));

        // Double-buffer offscreen once already painted so zooming never blanks or flashes
        const renderTarget =
          paintedScaleRef.current > 0 ? document.createElement("canvas") : canvas;
        const targetCtx = renderTarget.getContext("2d");
        if (!targetCtx) return;

        renderTarget.width = targetWidth;
        renderTarget.height = targetHeight;

        const renderTask = page.render({
          canvas: renderTarget,
          canvasContext: targetCtx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        cancelRender = () => renderTask.cancel();
        await renderTask.promise;
        if (cancelled) return;

        if (renderTarget !== canvas) {
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          context.drawImage(renderTarget, 0, 0);
        }

        paintedScaleRef.current = committedScale;
        setHasPaintedOnce(true);
        onPageRendered(pageNumber);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : "Unable to render PDF page.";
        if (!/cancel/i.test(msg)) {
          setPageError(msg);
        }
      }
    }

    void drawPage();

    return () => {
      cancelled = true;
      if (cancelRender) cancelRender();
    };
  }, [shouldRender, pdfDoc, pageNumber, committedScale, hasPaintedOnce, onPageRendered]);

  useEffect(() => {
    const excerpt = highlightExcerpt?.trim() ?? "";
    if (!shouldRender || excerpt.length < 4) {
      setHighlightRects([]);
      return;
    }

    let cancelled = false;
    async function computeHighlights() {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        if (cancelled) return;

        const items = textContent.items.flatMap((item) => {
          if (
            typeof item !== "object" ||
            item === null ||
            !("str" in item) ||
            typeof (item as { str?: unknown }).str !== "string" ||
            !("transform" in item) ||
            !Array.isArray((item as { transform?: unknown }).transform)
          ) {
            return [];
          }
          const raw = item as {
            str: string;
            transform: number[];
            width?: number;
            height?: number;
          };
          return [
            {
              str: raw.str,
              transform: raw.transform,
              width: typeof raw.width === "number" ? raw.width : 0,
              height: typeof raw.height === "number" ? raw.height : 0,
            },
          ];
        });

        const rects = computePdfHighlightRects(
          items,
          baseViewport.width,
          baseViewport.height,
          (x, y) => baseViewport.convertToViewportPoint(x, y) as [number, number],
          excerpt
        );
        if (!cancelled) {
          setHighlightRects(rects);
        }
      } catch {
        if (!cancelled) setHighlightRects([]);
      }
    }

    void computeHighlights();
    return () => {
      cancelled = true;
    };
  }, [shouldRender, pdfDoc, pageNumber, highlightExcerpt]);

  const displayWidth = Math.max(120, Math.round(pageDims.width * visualScale));
  const displayHeight = Math.max(160, Math.round(pageDims.height * visualScale));

  return (
    <div
      ref={setRef}
      data-page-number={pageNumber}
      data-testid={`pdf-page-container-${pageNumber}`}
      style={{ width: displayWidth, height: displayHeight }}
      className="relative mx-auto shrink-0 scroll-mt-4 overflow-hidden rounded-lg border border-line-subtle/90 bg-white shadow-[0_3px_14px_rgba(15,23,42,0.07)]"
    >
      {!hasPaintedOnce && !pageError ? (
        <div className="absolute inset-0 flex flex-col justify-between bg-white p-6">
          <div className="space-y-3">
            <div className="h-4 w-1/2 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-full animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-11/12 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-surface-secondary" />
          </div>
          <div className="my-6 h-32 w-full animate-pulse rounded-lg bg-surface-secondary/75" />
          <div className="space-y-2">
            <div className="h-3 w-5/6 animate-pulse rounded bg-surface-secondary" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-surface-secondary" />
          </div>
        </div>
      ) : null}

      {pageError ? (
        <div className="p-4 text-xs text-status-error">{pageError}</div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            aria-label={`${documentTitle} page ${pageNumber}`}
            className={`block h-full w-full transition-opacity duration-150 ${
              hasPaintedOnce ? "opacity-100" : "opacity-0"
            }`}
          />
          {highlightRects.length > 0 ? (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              {highlightRects.map((rect, idx) => (
                <div
                  key={idx}
                  data-testid="pdf-highlight-box"
                  style={{
                    left: `${rect.leftPct}%`,
                    top: `${rect.topPct}%`,
                    width: `${rect.widthPct}%`,
                    height: `${rect.heightPct}%`,
                  }}
                  className="absolute rounded-[2px] bg-[#5B21F6]/20 ring-1 ring-[#5B21F6]/40"
                />
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export function PdfViewer({
  contentUrl,
  documentTitle,
  targetPage,
  highlightExcerpt,
  navigationTrigger = 0,
  units,
  onLoadingStateChange,
}: PdfViewerProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const programmaticScrollLockUntil = useRef<number>(0);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(Math.max(1, targetPage));
  const pageNumberRef = useRef<number>(pageNumber);
  pageNumberRef.current = pageNumber;
  const [numPages, setNumPages] = useState<number>(1);
  const [showPageRail, setShowPageRail] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 640 : true
  );
  const [fitMode, setFitMode] = useState<"auto" | "manual">("auto");
  const [basePageSize, setBasePageSize] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });

  const [autoFitScale, setAutoFitScale] = useState<number>(1.0);
  const [manualZoom, setManualZoom] = useState<number>(1.0);
  const [committedManualScale, setCommittedManualScale] = useState<number>(1.0);

  const fitModeRef = useRef(fitMode);
  const autoFitScaleRef = useRef(autoFitScale);
  const manualZoomRef = useRef(manualZoom);
  const targetZoomRef = useRef<number>(1.0);
  const zoomRafRef = useRef<number | null>(null);
  const commitTimerRef = useRef<number | null>(null);
  const zoomAnchorRef = useRef<{
    clientOffsetX: number;
    clientOffsetY: number;
    prevScale: number;
  } | null>(null);
  const prevVisualScaleRef = useRef<number>(1.0);

  fitModeRef.current = fitMode;
  autoFitScaleRef.current = autoFitScale;
  manualZoomRef.current = manualZoom;

  const [loadingDoc, setLoadingDoc] = useState<boolean>(true);
  const [renderedPages, setRenderedPages] = useState<Set<number>>(() => new Set());
  const [pdfError, setPdfError] = useState<string | null>(null);

  const visualScale = fitMode === "auto" ? autoFitScale : manualZoom;
  const committedScale = fitMode === "auto" ? autoFitScale : committedManualScale;

  useEffect(() => {
    onLoadingStateChange?.(loadingDoc);
  }, [loadingDoc, onLoadingStateChange]);

  const scheduleCommittedZoom = useCallback((nextScale: number) => {
    if (commitTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(commitTimerRef.current);
    }
    if (typeof window !== "undefined") {
      commitTimerRef.current = window.setTimeout(() => {
        setCommittedManualScale(Number(nextScale.toFixed(3)));
        commitTimerRef.current = null;
      }, 150);
    }
  }, []);

  const animateZoomToward = useCallback(
    (
      nextTarget: number,
      anchor?: { clientOffsetX: number; clientOffsetY: number },
      immediate = false
    ) => {
      const clamped = Math.min(3.0, Math.max(0.4, nextTarget));
      const startScale =
        fitModeRef.current === "auto" ? autoFitScaleRef.current : manualZoomRef.current;

      if (fitModeRef.current === "auto") {
        manualZoomRef.current = startScale;
        setCommittedManualScale(startScale);
        setFitMode("manual");
      }

      const container = scrollContainerRef.current;
      if (container) {
        zoomAnchorRef.current = {
          clientOffsetX: anchor ? anchor.clientOffsetX : container.clientWidth / 2,
          clientOffsetY: anchor ? anchor.clientOffsetY : container.clientHeight / 2,
          prevScale: startScale,
        };
      }

      targetZoomRef.current = clamped;

      if (immediate) {
        if (zoomRafRef.current !== null && typeof window !== "undefined") {
          window.cancelAnimationFrame(zoomRafRef.current);
          zoomRafRef.current = null;
        }
        manualZoomRef.current = clamped;
        setManualZoom(clamped);
        scheduleCommittedZoom(clamped);
        return;
      }

      if (zoomRafRef.current !== null || typeof window === "undefined") {
        scheduleCommittedZoom(clamped);
        return;
      }

      const tick = () => {
        const current = manualZoomRef.current;
        const target = targetZoomRef.current;
        const diff = target - current;

        if (Math.abs(diff) < 0.0025) {
          zoomRafRef.current = null;
          manualZoomRef.current = target;
          setManualZoom(target);
          scheduleCommittedZoom(target);
          return;
        }

        const next = current + diff * 0.42;
        if (container) {
          zoomAnchorRef.current = {
            clientOffsetX: anchor ? anchor.clientOffsetX : container.clientWidth / 2,
            clientOffsetY: anchor ? anchor.clientOffsetY : container.clientHeight / 2,
            prevScale: current,
          };
        }
        manualZoomRef.current = next;
        setManualZoom(next);
        zoomRafRef.current = window.requestAnimationFrame(tick);
      };

      zoomRafRef.current = window.requestAnimationFrame(tick);
      scheduleCommittedZoom(clamped);
    },
    [scheduleCommittedZoom]
  );

  // Maintain viewport scroll focal anchor continuously across visual zoom frames
  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const anchor = zoomAnchorRef.current;
    const prevScale = anchor?.prevScale ?? prevVisualScaleRef.current;
    prevVisualScaleRef.current = visualScale;

    if (!container || !anchor || prevScale <= 0 || Math.abs(visualScale - prevScale) < 0.0001) {
      return;
    }

    const ratio = visualScale / prevScale;
    const contentX = container.scrollLeft + anchor.clientOffsetX;
    const contentY = container.scrollTop + anchor.clientOffsetY;
    container.scrollLeft = Math.max(0, contentX * ratio - anchor.clientOffsetX);
    container.scrollTop = Math.max(0, contentY * ratio - anchor.clientOffsetY);
    zoomAnchorRef.current = null;
  }, [visualScale]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined") {
        if (zoomRafRef.current !== null) window.cancelAnimationFrame(zoomRafRef.current);
        if (commitTimerRef.current !== null) window.clearTimeout(commitTimerRef.current);
      }
    };
  }, []);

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

  const navigateToPage = useCallback(
    (nextPage: number, smooth = true) => {
      const clamped = Math.min(Math.max(1, nextPage), Math.max(1, numPages));
      const jumpDistance = Math.abs(clamped - pageNumberRef.current);
      setPageNumber(clamped);
      const targetEl = pageElementsRef.current.get(clamped);
      if (targetEl) {
        const useSmooth = smooth && jumpDistance > 0 && jumpDistance <= 2;
        programmaticScrollLockUntil.current = Date.now() + (useSmooth ? 900 : 350);
        targetEl.scrollIntoView({
          behavior: useSmooth ? "smooth" : "auto",
          block: "start",
        });
      }
    },
    [numPages]
  );

  // Sync page when a citation/target page changes
  useEffect(() => {
    if (!pdfDoc) {
      setPageNumber(Math.max(1, targetPage));
      return;
    }
    navigateToPage(targetPage, false);
  }, [targetPage, navigationTrigger, contentUrl, pdfDoc, navigateToPage]);

  // Measure viewer container width cleanly for crisp Auto Fit scaling
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const updateFitScale = () => {
      const horizPad = container.clientWidth < 640 ? 20 : 40;
      const availWidth = Math.max(180, container.clientWidth - horizPad);
      const nextScale = Math.min(
        1.6,
        Math.max(0.28, availWidth / Math.max(200, basePageSize.width))
      );
      setAutoFitScale(Number(nextScale.toFixed(3)));
    };

    updateFitScale();
    const observer = new ResizeObserver(updateFitScale);
    observer.observe(container);
    return () => observer.disconnect();
  }, [basePageSize.width, showPageRail]);

  // Isolate Ctrl/Cmd+Wheel and trackpad pinch zoom strictly to the PDF viewer with proportional speed
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();

      let dy = event.deltaY;
      if (event.deltaMode === 1) dy *= 16;
      else if (event.deltaMode === 2) dy *= container.clientHeight;

      const base = fitModeRef.current === "auto" ? autoFitScaleRef.current : targetZoomRef.current;
      const factor = Math.exp(-dy * 0.0028);
      const next = base * factor;
      const rect = container.getBoundingClientRect();
      animateZoomToward(
        next,
        {
          clientOffsetX: event.clientX - rect.left,
          clientOffsetY: event.clientY - rect.top,
        },
        false
      );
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
  }, [animateZoomToward]);

  // Load and cache PDFDocumentProxy per contentUrl
  useEffect(() => {
    let cancelled = false;
    let cleanupTask: (() => Promise<void>) | null = null;

    async function loadPdfDocument() {
      setPdfDoc(null);
      setLoadingDoc(true);
      setPdfError(null);
      setRenderedPages(new Set());
      setFitMode("auto");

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
        setBasePageSize({
          width: Math.max(200, unitViewport.width),
          height: Math.max(200, unitViewport.height),
        });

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
    if (!pdfDoc || numPages <= 1) return;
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
  }, [pdfDoc, numPages, renderedPages.size]);

  const currentPageUnit =
    units.find(
      (u) => u.sourceLocation.kind === "page" && u.sourceLocation.pageNumber === pageNumber
    ) ??
    units.find(
      (u) => u.sourceLocation.kind === "ocr_image" && u.sourceLocation.pageNumber === pageNumber
    );

  const pageIndices = Array.from({ length: numPages }, (_, i) => i + 1);
  const isCurrentPageReady = !loadingDoc && renderedPages.has(pageNumber);
  const defaultAspect = basePageSize.height / Math.max(1, basePageSize.width);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-shell">
      {/* Compact Clean Single-Row PDF Toolbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-line-subtle bg-surface-page px-3.5">
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowPageRail((v) => !v)}
            aria-label="Toggle page sidebar"
            title="Toggle page thumbnails"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary ${
              showPageRail
                ? "border-brand-primary/40 bg-brand-tint text-brand-primary"
                : "border-line-subtle text-ink-secondary hover:bg-surface-secondary hover:text-ink-primary"
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
          </button>

          <div className="inline-flex items-center rounded-lg border border-line-subtle bg-surface-secondary/50 p-0.5">
            <button
              type="button"
              onClick={() => navigateToPage(pageNumber - 1)}
              disabled={pageNumber <= 1 || loadingDoc}
              aria-label="Previous PDF page"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-primary transition-colors hover:bg-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
            </button>
            <span
              data-testid="pdf-page-indicator"
              data-ready={isCurrentPageReady ? "true" : "false"}
              className="px-2 text-[11px] font-semibold whitespace-nowrap text-ink-primary tabular-nums"
            >
              {pageNumber} / {numPages}
            </span>
            <button
              type="button"
              onClick={() => navigateToPage(pageNumber + 1)}
              disabled={pageNumber >= numPages || loadingDoc}
              aria-label="Next PDF page"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-primary transition-colors hover:bg-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
            >
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line-subtle bg-surface-secondary/50 p-0.5">
          <button
            type="button"
            onClick={() => animateZoomToward(visualScale * 0.86)}
            aria-label="Zoom out"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-primary transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              targetZoomRef.current = autoFitScale;
              manualZoomRef.current = autoFitScale;
              setManualZoom(autoFitScale);
              setCommittedManualScale(autoFitScale);
              setFitMode("auto");
            }}
            title="Reset to Auto Fit width"
            data-testid="pdf-zoom-indicator"
            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums transition-colors ${
              fitMode === "auto"
                ? "bg-white text-brand-primary shadow-2xs"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            {fitMode === "auto"
              ? `Fit ${Math.round(visualScale * 100)}%`
              : `${Math.round(visualScale * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => animateZoomToward(visualScale * 1.16)}
            aria-label="Zoom in"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-primary transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Main Content Area: Every-Page Thumbnail Strip + Smooth Zoomable Pages */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showPageRail && !loadingDoc && pdfDoc ? (
          <nav
            ref={railRef}
            aria-label="PDF pages"
            data-lenis-prevent="true"
            className="flex w-[104px] shrink-0 flex-col items-center gap-3.5 overflow-y-auto overscroll-contain border-r border-line-subtle bg-[#F7F8FA] px-2.5 py-3.5"
          >
            {pageIndices.map((p) => (
              <PdfPageThumbnail
                key={`${contentUrl}-thumb-${p}`}
                pdfDoc={pdfDoc}
                pageNumber={p}
                active={pageNumber === p}
                railRootRef={railRef}
                defaultAspect={defaultAspect}
                onSelect={(page) => navigateToPage(page)}
              />
            ))}
          </nav>
        ) : null}

        <div
          ref={scrollContainerRef}
          data-lenis-prevent="true"
          style={{
            touchAction: "pan-x pan-y pinch-zoom",
            WebkitOverflowScrolling: "touch",
          }}
          className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-2.5 sm:p-4"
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
            <DocumentViewerSkeleton label="Preparing..." />
          ) : (
            <div className="space-y-4">
              {pageIndices.map((p) => (
                <PdfPageCanvas
                  key={`${contentUrl}-${p}`}
                  pdfDoc={pdfDoc}
                  pageNumber={p}
                  visualScale={visualScale}
                  committedScale={committedScale}
                  defaultWidth={basePageSize.width}
                  defaultHeight={basePageSize.height}
                  documentTitle={documentTitle}
                  eager={Math.abs(p - pageNumber) <= 1}
                  highlightExcerpt={p === targetPage ? highlightExcerpt : null}
                  registerPageElement={registerPageElement}
                  onPageRendered={handlePageRendered}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
