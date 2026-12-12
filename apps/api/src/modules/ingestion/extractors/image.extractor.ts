import {
  ExtractionError,
  type ExtractionResult,
  type ExtractorInput,
  type FormatExtractor,
  type OcrProvider,
} from "../types.js";
import { normalizeLineText, streamToBoundedBuffer } from "../utils/extraction-helpers.js";

const MIME_BY_IMAGE_FORMAT: Record<string, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  tiff: "image/tiff",
  webp: "image/webp",
};

export class ImageOcrExtractor implements FormatExtractor {
  public readonly extractorName = "image-ocr-extractor";
  public readonly supportedFormats = ["png", "jpeg", "tiff", "webp"] as const;

  constructor(private readonly ocrProvider: OcrProvider | null) {}

  canHandle(detectedFormat: string): boolean {
    return (this.supportedFormats as readonly string[]).includes(detectedFormat);
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    if (!this.ocrProvider) {
      throw new ExtractionError(
        "OCR_UNAVAILABLE",
        "OCR provider is disabled or unavailable for image extraction.",
        { unsupported: true }
      );
    }

    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);
    const mimeType = MIME_BY_IMAGE_FORMAT[input.detectedFormat] ?? "image/png";

    let ocrResult: { text: string; confidence?: number };
    try {
      ocrResult = await this.ocrProvider.recognizeImage(buffer, mimeType);
    } catch (err) {
      throw new ExtractionError(
        "IMAGE_OCR_FAILED",
        `OCR failed for image "${input.originalFilename}": ${err instanceof Error ? err.message : "unknown error"}`
      );
    }

    const cleaned = normalizeLineText(ocrResult.text);
    const warnings: string[] = [];

    if (!cleaned) {
      warnings.push(
        `No readable text detected by OCR in image "${input.originalFilename}". Indexed with image metadata fallback.`
      );
    } else if (ocrResult.confidence !== undefined && ocrResult.confidence < 0.6) {
      warnings.push(
        `Low OCR confidence (${Math.round(ocrResult.confidence * 100)}%); extracted text may contain recognition errors.`
      );
    }

    return {
      detectedFormat: input.detectedFormat,
      category: "image",
      units: [
        {
          contentType: "ocr_text",
          content:
            cleaned ||
            `Visual image "${input.originalFilename}" (${input.detectedFormat.toUpperCase()}) contains no readable OCR text.`,
          sectionTitle: input.originalFilename,
          sourceLabel: `Image "${input.originalFilename}" (OCR)`,
          location: {
            kind: "ocr_image",
            imageLabel: input.originalFilename,
            ...(ocrResult.confidence !== undefined ? { ocrConfidence: ocrResult.confidence } : {}),
          },
        },
      ],
      warnings,
      ocrUsed: true,
      metadata: {
        ocrProvider: this.ocrProvider.providerName,
        ...(ocrResult.confidence !== undefined ? { ocrConfidence: ocrResult.confidence } : {}),
      },
    };
  }
}
