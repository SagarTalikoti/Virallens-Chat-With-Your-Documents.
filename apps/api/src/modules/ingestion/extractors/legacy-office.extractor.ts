import WordExtractor from "word-extractor";
import {
  ExtractionError,
  type ExtractedTable,
  type ExtractedUnit,
  type ExtractionResult,
  type ExtractorInput,
  type FormatExtractor,
} from "../types.js";
import {
  formatTableAsMarkdown,
  normalizeLineText,
  streamToBoundedBuffer,
} from "../utils/extraction-helpers.js";

function decodeRtfToTextAndTables(rtfInput: string): {
  paragraphs: string[];
  tables: ExtractedTable[];
} {
  // Strip binary/ignored header groups like fonttbl, colortbl, stylesheet, info, pict
  const skipDestinations = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "footer",
    "fldinst",
    "listtable",
    "listoverridetable",
    "rsidtbl",
    "generator",
  ]);

  let out = "";
  const stack: Array<{ uc: number; skip: boolean }> = [{ uc: 1, skip: false }];
  let i = 0;

  while (i < rtfInput.length) {
    const ch = rtfInput[i]!;
    const current = stack[stack.length - 1]!;

    if (ch === "{") {
      stack.push({ uc: current.uc, skip: current.skip });
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (stack.length > 1) stack.pop();
      i += 1;
      continue;
    }
    if (ch === "\\") {
      const next = rtfInput[i + 1];
      if (!next) break;

      if (next === "\\" || next === "{" || next === "}") {
        if (!current.skip) out += next;
        i += 2;
        continue;
      }
      if (next === "'") {
        const hex = rtfInput.slice(i + 2, i + 4);
        const code = Number.parseInt(hex, 16);
        if (!current.skip && Number.isFinite(code)) {
          out += String.fromCharCode(code);
        }
        i += 4;
        continue;
      }
      if (next === "*") {
        current.skip = true;
        i += 2;
        continue;
      }
      if (next === "~") {
        if (!current.skip) out += " ";
        i += 2;
        continue;
      }
      if (next === "\r" || next === "\n") {
        if (!current.skip) out += "\n";
        i += 2;
        continue;
      }

      const match = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtfInput.slice(i + 1));
      if (!match?.[1]) {
        i += 2;
        continue;
      }
      const word = match[1];
      const arg = match[2] !== undefined ? Number(match[2]) : undefined;
      i += 1 + match[0].length;

      if (skipDestinations.has(word)) {
        current.skip = true;
        continue;
      }
      if (word === "uc" && arg !== undefined) {
        current.uc = Math.max(0, arg);
        continue;
      }
      if (current.skip) continue;

      if (word === "u" && arg !== undefined) {
        const codePoint = arg < 0 ? arg + 65536 : arg;
        out += String.fromCharCode(codePoint);
        i += current.uc;
      } else if (word === "par" || word === "line") {
        out += "\n";
      } else if (word === "tab" || word === "cell") {
        out += "\t";
      } else if (word === "row") {
        out += "\n__RTF_ROW__\n";
      }
      continue;
    }

    if (!current.skip && ch !== "\r" && ch !== "\n") {
      out += ch;
    }
    i += 1;
  }

  const lines = out.split("\n");
  const paragraphs: string[] = [];
  const tables: ExtractedTable[] = [];
  let pendingTableRows: string[][] = [];

  for (const rawLine of lines) {
    if (rawLine === "__RTF_ROW__") continue;
    if (rawLine.includes("\t")) {
      const cells = rawLine
        .split("\t")
        .map((c) => normalizeLineText(c))
        .filter((_, idx, arr) => !(idx === arr.length - 1 && arr[idx] === ""));
      if (cells.some((c) => c.length > 0)) {
        pendingTableRows.push(cells);
      }
      continue;
    }

    if (pendingTableRows.length > 0) {
      tables.push({
        headers: pendingTableRows[0] ?? [],
        rows: pendingTableRows.slice(1),
      });
      pendingTableRows = [];
    }

    const cleaned = normalizeLineText(rawLine);
    if (cleaned) {
      paragraphs.push(cleaned);
    }
  }

  if (pendingTableRows.length > 0) {
    tables.push({
      headers: pendingTableRows[0] ?? [],
      rows: pendingTableRows.slice(1),
    });
  }

  return { paragraphs, tables };
}

export class LegacyOfficeExtractor implements FormatExtractor {
  public readonly extractorName = "legacy-office-extractor";
  public readonly supportedFormats = ["doc", "rtf"] as const;
  private readonly wordExtractor = new WordExtractor();

  canHandle(detectedFormat: string): boolean {
    return (this.supportedFormats as readonly string[]).includes(detectedFormat);
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);

    if (input.detectedFormat === "rtf") {
      const raw = buffer.toString("latin1");
      if (!raw.trimStart().startsWith("{\\rtf")) {
        throw new ExtractionError("CORRUPTED_RTF", "Invalid RTF header.");
      }
      const { paragraphs, tables } = decodeRtfToTextAndTables(raw);
      const units: ExtractedUnit[] = [];

      paragraphs.forEach((p, idx) => {
        units.push({
          contentType: "text",
          content: p,
          sectionTitle: "RTF Document",
          sourceLabel: `RTF Document, ¶${idx + 1}`,
          location: { kind: "section", sectionTitle: "RTF Document", paragraphIndex: idx + 1 },
        });
      });

      tables.forEach((tbl, idx) => {
        units.push({
          contentType: "table",
          content: formatTableAsMarkdown(tbl),
          sectionTitle: "RTF Document",
          sourceLabel: `RTF Document, Table ${idx + 1}`,
          location: {
            kind: "section",
            sectionTitle: "RTF Document",
            paragraphIndex: paragraphs.length + idx + 1,
          },
          tables: [tbl],
        });
      });

      if (units.length === 0) {
        throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "RTF file contains no readable text.");
      }

      return {
        detectedFormat: "rtf",
        category: "document",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { paragraphCount: paragraphs.length, tableCount: tables.length },
      };
    }

    // Legacy .doc via word-extractor
    let body = "";
    try {
      const doc = await this.wordExtractor.extract(buffer);
      body = normalizeLineText(doc.getBody());
    } catch {
      throw new ExtractionError("CORRUPTED_DOC", "Unable to extract text from legacy .doc file.");
    }

    if (!body) {
      throw new ExtractionError(
        "EMPTY_EXTRACTED_CONTENT",
        "Legacy .doc file contains no readable text."
      );
    }

    const paragraphs = body
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const units: ExtractedUnit[] = paragraphs.map((p, idx) => ({
      contentType: "text",
      content: p,
      sectionTitle: "Word Document",
      sourceLabel: `Word Document, ¶${idx + 1}`,
      location: { kind: "section", sectionTitle: "Word Document", paragraphIndex: idx + 1 },
    }));

    return {
      detectedFormat: "doc",
      category: "document",
      units,
      warnings: ["Legacy .doc binary extraction preserves paragraphs; complex tables may flatten."],
      ocrUsed: false,
      metadata: { paragraphCount: units.length },
    };
  }
}
