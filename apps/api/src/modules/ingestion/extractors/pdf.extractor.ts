import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  ExtractionError,
  type ExtractedTable,
  type ExtractedUnit,
  type ExtractionResult,
  type ExtractorInput,
  type FormatExtractor,
  type OcrProvider,
} from "../types.js";
import {
  formatTableAsMarkdown,
  normalizeLineText,
  streamToBoundedBuffer,
} from "../utils/extraction-helpers.js";

interface PositionedSpan {
  x: number;
  y: number;
  width: number;
  text: string;
}

interface PdfLine {
  y: number;
  spans: PositionedSpan[];
  cells: string[];
  rawText: string;
}

export type PdfPageRasterizer = (page: pdfjsLib.PDFPageProxy) => Promise<Buffer | null>;

function groupSpansIntoLines(spans: PositionedSpan[]): PdfLine[] {
  if (spans.length === 0) return [];

  // PDF coordinates have origin at bottom-left, so higher y is higher on page
  const sorted = [...spans].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const lineBuckets: Array<{ y: number; spans: PositionedSpan[] }> = [];
  for (const span of sorted) {
    const existing = lineBuckets.find((b) => Math.abs(b.y - span.y) <= 3);
    if (existing) {
      existing.spans.push(span);
    } else {
      lineBuckets.push({ y: span.y, spans: [span] });
    }
  }

  return lineBuckets
    .map((bucket) => {
      const lineSpans = bucket.spans.sort((a, b) => a.x - b.x);
      const cells: string[] = [];
      let currentCell = "";
      let prevEnd = -Infinity;

      for (const s of lineSpans) {
        const clean = s.text.replace(/\s+/g, " ");
        if (!clean.trim()) continue;
        const gap = s.x - prevEnd;
        if (prevEnd > -Infinity && gap > 18) {
          if (currentCell.trim()) {
            cells.push(currentCell.trim());
          }
          currentCell = clean.trim();
        } else if (prevEnd > -Infinity && gap > 2 && currentCell && !currentCell.endsWith(" ")) {
          currentCell += ` ${clean.trim()}`;
        } else {
          currentCell += clean;
        }
        prevEnd = s.x + Math.max(s.width, clean.length * 4);
      }
      if (currentCell.trim()) {
        cells.push(currentCell.trim());
      }

      return {
        y: bucket.y,
        spans: lineSpans,
        cells,
        rawText: cells.join(" ").trim(),
      };
    })
    .filter((l) => l.rawText.length > 0);
}

function extractPageTextAndTables(
  lines: PdfLine[],
  pageNumber: number
): {
  text: string;
  tables: ExtractedTable[];
  uncertainTableLayout: boolean;
} {
  const tables: ExtractedTable[] = [];
  const outputBlocks: string[] = [];
  let uncertainTableLayout = false;

  let i = 0;
  while (i < lines.length) {
    const current = lines[i]!;
    if (current.cells.length >= 2) {
      const tableLines: PdfLine[] = [current];
      let j = i + 1;
      while (j < lines.length && lines[j]!.cells.length >= 2) {
        tableLines.push(lines[j]!);
        j += 1;
      }

      if (tableLines.length >= 2) {
        const colCounts = new Set(tableLines.map((l) => l.cells.length));
        if (colCounts.size > 1) {
          uncertainTableLayout = true;
        }
        const headers = tableLines[0]!.cells;
        const rows = tableLines.slice(1).map((l) => l.cells);
        const table: ExtractedTable = {
          caption: `Page ${pageNumber}`,
          headers,
          rows,
        };
        tables.push(table);
        outputBlocks.push(formatTableAsMarkdown(table));
        i = j;
        continue;
      }
    }

    outputBlocks.push(current.rawText);
    i += 1;
  }

  return {
    text: normalizeLineText(outputBlocks.join("\n")),
    tables,
    uncertainTableLayout,
  };
}

export class PdfExtractor implements FormatExtractor {
  public readonly extractorName = "pdfjs-extractor";
  public readonly supportedFormats = ["pdf"] as const;

  constructor(
    private readonly ocrProvider: OcrProvider | null = null,
    private readonly rasterizer: PdfPageRasterizer | null = null
  ) {}

  canHandle(detectedFormat: string): boolean {
    return detectedFormat === "pdf";
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);

    let pdfDoc: pdfjsLib.PDFDocumentProxy;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    try {
      loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(buffer),
        useWorkerFetch: false,
        useSystemFonts: false,
        disableFontFace: true,
        verbosity: 0,
      });
      pdfDoc = await loadingTask.promise;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (/password/i.test(msg)) {
        throw new ExtractionError(
          "PDF_PASSWORD_PROTECTED",
          "Password-protected PDFs are not supported."
        );
      }
      throw new ExtractionError("CORRUPTED_PDF", "Unable to parse PDF document structure.");
    }

    try {
      const pageCount = pdfDoc.numPages;
      if (pageCount <= 0) {
        throw new ExtractionError("CORRUPTED_PDF", "PDF contains zero pages.");
      }
      if (pageCount > input.limits.maxPdfPages) {
        throw new ExtractionError(
          "PDF_PAGE_LIMIT_EXCEEDED",
          `PDF has ${pageCount} pages, exceeding maximum limit of ${input.limits.maxPdfPages}.`
        );
      }

      const units: ExtractedUnit[] = [];
      const warnings: string[] = [];
      let totalNonWhitespace = 0;
      let pagesWithText = 0;
      let uncertainLayoutCount = 0;

      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
        const page = await pdfDoc.getPage(pageNumber);
        let extracted: ReturnType<typeof extractPageTextAndTables>;
        try {
          const textContent = (await page.getTextContent()) as { items: unknown[] };

          const spans: PositionedSpan[] = [];
          for (const rawItem of textContent.items) {
            if (typeof rawItem !== "object" || rawItem === null) continue;
            const item = rawItem as { str?: unknown; width?: unknown; transform?: unknown };
            if (typeof item.str !== "string" || !Array.isArray(item.transform)) continue;
            const transform = item.transform as number[];
            spans.push({
              x: typeof transform[4] === "number" ? transform[4] : 0,
              y: typeof transform[5] === "number" ? transform[5] : 0,
              width: typeof item.width === "number" ? item.width : 0,
              text: item.str,
            });
          }

          const lines = groupSpansIntoLines(spans);
          extracted = extractPageTextAndTables(lines, pageNumber);
        } finally {
          page.cleanup?.();
        }
        const nonWsCount = extracted.text.replace(/\s+/g, "").length;
        totalNonWhitespace += nonWsCount;
        if (nonWsCount >= 20) {
          pagesWithText += 1;
        }
        if (extracted.uncertainTableLayout) {
          uncertainLayoutCount += 1;
        }

        if (extracted.text) {
          units.push({
            contentType:
              extracted.tables.length > 0 && extracted.text.startsWith("|") ? "table" : "text",
            content: extracted.text,
            sectionTitle: `Page ${pageNumber}`,
            sourceLabel: `Page ${pageNumber}`,
            location: { kind: "page", pageNumber },
            ...(extracted.tables.length > 0 ? { tables: extracted.tables } : {}),
          });
        }
      }

      if (uncertainLayoutCount > 0) {
        warnings.push(
          `Inconsistent column counts detected on ${uncertainLayoutCount} page(s); verify table row alignment.`
        );
      }

      const looksScanned =
        totalNonWhitespace < 15 ||
        (pagesWithText / pageCount < 0.2 && totalNonWhitespace / pageCount < 25);

      if (looksScanned) {
        if (this.ocrProvider && this.rasterizer) {
          const ocrUnits: ExtractedUnit[] = [];
          for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
            const page = await pdfDoc.getPage(pageNumber);
            let pngBuf: Buffer | null = null;
            try {
              pngBuf = await this.rasterizer(page);
            } finally {
              page.cleanup?.();
            }
            if (!pngBuf) continue;
            const ocrRes = await this.ocrProvider.recognizeImage(pngBuf, "image/png");
            const cleaned = normalizeLineText(ocrRes.text);
            if (cleaned) {
              ocrUnits.push({
                contentType: "ocr_text",
                content: cleaned,
                sectionTitle: `Page ${pageNumber} (OCR)`,
                sourceLabel: `Page ${pageNumber} (OCR)`,
                location: {
                  kind: "ocr_image",
                  imageLabel: `Page ${pageNumber}`,
                  pageNumber,
                  ...(ocrRes.confidence !== undefined ? { ocrConfidence: ocrRes.confidence } : {}),
                },
              });
            }
          }

          if (ocrUnits.length > 0) {
            warnings.push("Scanned or image-based PDF detected; text was extracted using OCR.");
            return {
              detectedFormat: "pdf",
              category: "document",
              units: ocrUnits,
              warnings,
              ocrUsed: true,
              pageCount,
              metadata: {
                pageCount,
                pagesExtracted: ocrUnits.length,
                ocrProvider: this.ocrProvider.providerName,
              },
            };
          }
        }

        throw new ExtractionError(
          "SCANNED_PDF_OCR_REQUIRED",
          "Scanned or image-only PDF detected; searchable text layer is missing and OCR could not extract readable text."
        );
      }

      if (units.length === 0) {
        throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "PDF contains no extractable text.");
      }

      return {
        detectedFormat: "pdf",
        category: "document",
        units,
        warnings,
        ocrUsed: false,
        pageCount,
        metadata: {
          pageCount,
          pagesWithText,
          totalNonWhitespaceChars: totalNonWhitespace,
        },
      };
    } finally {
      if (loadingTask) {
        await loadingTask.destroy();
      } else {
        await pdfDoc.cleanup();
      }
    }
  }
}
