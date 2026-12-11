import type { FormatCategory, SourceLocation } from "@virallens/shared";
import type { Readable } from "node:stream";

export type ExtractedUnitContentType = "text" | "table" | "code" | "email" | "ocr_text";

export interface ExtractionLimits {
  maxFileSizeBytes: number;
  maxPdfPages: number;
  maxSpreadsheetSheets: number;
  maxPresentationSlides: number;
  maxExtractedChars: number;
  maxArchiveUncompressedBytes: number;
  maxArchiveEntries: number;
  maxCompressionRatio: number;
}

export interface ExtractedTable {
  caption?: string;
  headers: string[];
  rows: string[][];
}

export interface ExtractedUnit {
  contentType: ExtractedUnitContentType;
  content: string;
  location: SourceLocation;
  sourceLabel: string;
  sectionTitle?: string;
  tables?: ExtractedTable[];
}

export interface ExtractionResult {
  detectedFormat: string;
  category: FormatCategory;
  units: ExtractedUnit[];
  warnings: string[];
  ocrUsed: boolean;
  pageCount?: number;
  metadata: Record<string, unknown>;
}

export interface ExtractorInput {
  stream: Readable;
  fileSizeBytes: number;
  detectedFormat: string;
  fileExtension: string;
  originalFilename: string;
  limits: ExtractionLimits;
}

export class ExtractionError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly unsupported: boolean;

  constructor(
    code: string,
    message: string,
    options: { retryable?: boolean; unsupported?: boolean } = {}
  ) {
    super(message);
    this.name = "ExtractionError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.unsupported = options.unsupported ?? false;
  }
}

export interface FormatExtractor {
  readonly extractorName: string;
  readonly supportedFormats: readonly string[];
  canHandle(detectedFormat: string): boolean;
  extract(input: ExtractorInput): Promise<ExtractionResult>;
}

export interface OcrProvider {
  readonly providerName: string;
  recognizeImage(
    imageBuffer: Buffer,
    mimeType: string
  ): Promise<{
    text: string;
    confidence?: number;
  }>;
  releaseIdle?(): Promise<void>;
  terminate?(): Promise<void>;
}

export interface ExtractorRegistry {
  register(extractor: FormatExtractor): void;
  resolve(detectedFormat: string): FormatExtractor | null;
  listSupportedFormats(): string[];
}
