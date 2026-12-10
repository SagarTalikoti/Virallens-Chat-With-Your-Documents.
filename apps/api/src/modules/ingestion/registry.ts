import { CodeExtractor } from "./extractors/code.extractor.js";
import { EmailExtractor } from "./extractors/email.extractor.js";
import { ImageOcrExtractor } from "./extractors/image.extractor.js";
import { LegacyOfficeExtractor } from "./extractors/legacy-office.extractor.js";
import { OoxmlOdfExtractor } from "./extractors/ooxml-odf.extractor.js";
import { PdfExtractor, type PdfPageRasterizer } from "./extractors/pdf.extractor.js";
import { SpreadsheetExtractor } from "./extractors/spreadsheet.extractor.js";
import { WebDataExtractor } from "./extractors/web-data.extractor.js";
import {
  ExtractionError,
  type ExtractorRegistry,
  type FormatExtractor,
  type OcrProvider,
} from "./types.js";

export class DefaultExtractorRegistry implements ExtractorRegistry {
  private readonly extractors: FormatExtractor[] = [];

  register(extractor: FormatExtractor): void {
    this.extractors.push(extractor);
  }

  resolve(detectedFormat: string): FormatExtractor | null {
    return this.extractors.find((ext) => ext.canHandle(detectedFormat)) ?? null;
  }

  listSupportedFormats(): string[] {
    const set = new Set<string>();
    for (const ext of this.extractors) {
      for (const fmt of ext.supportedFormats) {
        set.add(fmt);
      }
    }
    return [...set].sort();
  }
}

export function createDefaultExtractorRegistry(options: {
  ocrProvider: OcrProvider | null;
  pdfRasterizer?: PdfPageRasterizer | null;
}): DefaultExtractorRegistry {
  const registry = new DefaultExtractorRegistry();
  registry.register(new PdfExtractor(options.ocrProvider, options.pdfRasterizer ?? null));
  registry.register(new OoxmlOdfExtractor());
  registry.register(new LegacyOfficeExtractor());
  registry.register(new SpreadsheetExtractor());
  registry.register(new WebDataExtractor());
  registry.register(new EmailExtractor());
  registry.register(new CodeExtractor());
  registry.register(new ImageOcrExtractor(options.ocrProvider));
  return registry;
}

export function unsupportedFormatError(detectedFormat: string): ExtractionError {
  return new ExtractionError(
    "UNSUPPORTED_EXTRACTION_FORMAT",
    `Extraction for legacy binary format "${detectedFormat}" is not yet supported. Convert to a modern equivalent (such as .xlsx, .pptx, or .pdf).`,
    { unsupported: true }
  );
}
