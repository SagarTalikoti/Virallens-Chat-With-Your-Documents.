import { createCanvas } from "@napi-rs/canvas";
import type { PdfPageRasterizer } from "../extractors/pdf.extractor.js";

const MAX_RASTER_EDGE_PX = 1800;

/**
 * Rasterizes a pdfjs page into a bounded white-background PNG buffer for Tesseract OCR.
 * Caps output pixel dimensions so large engineering sheets or posters cannot trigger OOM.
 */
export function createNodePdfPageRasterizer(): PdfPageRasterizer {
  return async (page) => {
    try {
      const unitViewport = page.getViewport({ scale: 1 });
      const maxDim = Math.max(unitViewport.width, unitViewport.height, 1);
      const scale = Math.min(2, MAX_RASTER_EDGE_PX / maxDim);
      const viewport = page.getViewport({ scale });
      const width = Math.max(1, Math.ceil(viewport.width));
      const height = Math.max(1, Math.ceil(viewport.height));

      const canvas = createCanvas(width, height);
      const context = canvas.getContext("2d");
      context.fillStyle = "#FFFFFF";
      context.fillRect(0, 0, width, height);

      const renderablePage = page as unknown as {
        render: (params: { canvas: unknown; canvasContext: unknown; viewport: unknown }) => {
          promise: Promise<void>;
        };
      };
      await renderablePage.render({
        canvas,
        canvasContext: context,
        viewport,
      }).promise;

      return canvas.toBuffer("image/png");
    } catch {
      return null;
    }
  };
}
