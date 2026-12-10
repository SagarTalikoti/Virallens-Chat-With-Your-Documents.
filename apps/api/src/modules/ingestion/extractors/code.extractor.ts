import {
  ExtractionError,
  type ExtractedUnit,
  type ExtractionResult,
  type ExtractorInput,
  type FormatExtractor,
} from "../types.js";
import { streamToBoundedBuffer } from "../utils/extraction-helpers.js";

const LINES_PER_CODE_UNIT = 80;

const SYMBOL_PATTERNS = [
  /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/,
  /^(?:export\s+)?(?:class|interface|type|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/,
  /^(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/,
  /^func\s+(?:\([^)]*\)\s+)?([A-Za-z_][A-Za-z0-9_]*)/,
  /^(?:CREATE|ALTER)\s+(?:TABLE|INDEX|VIEW|FUNCTION)\s+([A-Za-z_][A-Za-z0-9_.]*)/i,
];

function detectTopSymbol(lines: string[]): string | undefined {
  for (const raw of lines) {
    const trimmed = raw.trim();
    for (const pattern of SYMBOL_PATTERNS) {
      const match = pattern.exec(trimmed);
      if (match?.[1]) return match[1];
    }
  }
  return undefined;
}

export class CodeExtractor implements FormatExtractor {
  public readonly extractorName = "source-code-extractor";
  public readonly supportedFormats = [
    "js",
    "ts",
    "jsx",
    "tsx",
    "py",
    "go",
    "java",
    "c",
    "cpp",
    "sql",
    "css",
  ] as const;

  canHandle(detectedFormat: string): boolean {
    return (this.supportedFormats as readonly string[]).includes(detectedFormat);
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/^\uFEFF/, "");
    const lines = text.split(/\r?\n/);

    const units: ExtractedUnit[] = [];
    for (let i = 0; i < lines.length; i += LINES_PER_CODE_UNIT) {
      const slice = lines.slice(i, i + LINES_PER_CODE_UNIT);
      const lineStart = i + 1;
      const lineEnd = i + slice.length;
      const body = slice
        .map((line, idx) => `${lineStart + idx}: ${line}`)
        .join("\n")
        .trimEnd();
      if (!body.trim()) continue;

      const symbolName = detectTopSymbol(slice);
      units.push({
        contentType: "code",
        content: body,
        sectionTitle: symbolName ?? input.originalFilename,
        sourceLabel: `${input.originalFilename} (lines ${lineStart}–${lineEnd})`,
        location: {
          kind: "code_lines",
          filePath: input.originalFilename,
          lineStart,
          lineEnd,
          ...(symbolName ? { symbolName } : {}),
        },
      });
    }

    if (units.length === 0) {
      throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "Source code file is empty.");
    }

    return {
      detectedFormat: input.detectedFormat,
      category: "code",
      units,
      warnings: [],
      ocrUsed: false,
      metadata: { lineCount: lines.length, unitCount: units.length },
    };
  }
}
