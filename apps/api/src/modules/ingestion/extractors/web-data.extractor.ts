import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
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

const safeXmlParser = new XMLParser({
  ignoreAttributes: false,
  processEntities: false,
});

function extractMarkdownSectionsAndTables(md: string): ExtractedUnit[] {
  const lines = md.replace(/^\uFEFF/, "").split(/\r?\n/);
  const units: ExtractedUnit[] = [];
  let currentHeading = "Document";
  let buffer: string[] = [];
  let sectionLineStart = 1;

  const flushSection = (endLine: number) => {
    const raw = buffer.join("\n").trim();
    buffer = [];
    if (!raw) return;

    // Detect simple Markdown pipe tables inside the section
    const tables: ExtractedTable[] = [];
    const rawLines = raw.split("\n");
    let i = 0;
    while (i < rawLines.length - 1) {
      const line = rawLines[i]!.trim();
      const next = rawLines[i + 1]!.trim();
      if (line.includes("|") && /^\|?[\s:-]+\|[\s|:-]*$/.test(next)) {
        const parsePipeRow = (r: string) =>
          r
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim());
        const headers = parsePipeRow(line);
        const rows: string[][] = [];
        let j = i + 2;
        while (j < rawLines.length && rawLines[j]!.includes("|")) {
          rows.push(parsePipeRow(rawLines[j]!));
          j += 1;
        }
        tables.push({ caption: currentHeading, headers, rows });
        i = j;
        continue;
      }
      i += 1;
    }

    units.push({
      contentType: tables.length > 0 && raw.startsWith("|") ? "table" : "text",
      content: raw,
      sectionTitle: currentHeading,
      sourceLabel: `${currentHeading} (lines ${sectionLineStart}–${endLine})`,
      location: {
        kind: "section",
        sectionTitle: currentHeading,
      },
      ...(tables.length > 0 ? { tables } : {}),
    });
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    const headingMatch = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (headingMatch?.[1]) {
      flushSection(idx);
      currentHeading = headingMatch[1].trim().slice(0, 140);
      sectionLineStart = idx + 1;
    }
    buffer.push(line);
  }
  flushSection(lines.length);
  return units;
}

function summarizeJsonValue(value: unknown, path: string, units: ExtractedUnit[]): void {
  if (Array.isArray(value)) {
    if (value.length === 0) return;
    if (value.every((item) => typeof item === "object" && item !== null && !Array.isArray(item))) {
      const headerSet = new Set<string>();
      for (const item of value.slice(0, 100)) {
        for (const k of Object.keys(item as Record<string, unknown>)) {
          headerSet.add(k);
        }
      }
      const headers = [...headerSet].slice(0, 30);
      const rows = value.map((item) => {
        const rec = item as Record<string, unknown>;
        return headers.map((h) => {
          const v = rec[h];
          if (v === null || v === undefined) return "";
          if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
            return String(v);
          }
          return JSON.stringify(v);
        });
      });
      const table: ExtractedTable = { caption: path, headers, rows };
      units.push({
        contentType: "table",
        content: formatTableAsMarkdown(table),
        sectionTitle: path,
        sourceLabel: `JSON path ${path} (${rows.length} items)`,
        location: { kind: "structured_text", pathOrHeading: path },
        tables: [table],
      });
      return;
    }
  }

  const serialized = JSON.stringify(value, null, 2);
  if (serialized.length <= 4000 || typeof value !== "object" || value === null) {
    units.push({
      contentType: "text",
      content: `${path}: ${serialized}`,
      sectionTitle: path,
      sourceLabel: `JSON path ${path}`,
      location: { kind: "structured_text", pathOrHeading: path },
    });
    return;
  }

  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    summarizeJsonValue(v, path === "$" ? `$.${k}` : `${path}.${k}`, units);
  }
}

export class WebDataExtractor implements FormatExtractor {
  public readonly extractorName = "web-data-extractor";
  public readonly supportedFormats = ["txt", "html", "xml", "json", "markdown"] as const;

  canHandle(detectedFormat: string): boolean {
    return (this.supportedFormats as readonly string[]).includes(detectedFormat);
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/^\uFEFF/, "");

    if (input.detectedFormat === "txt") {
      const lines = text.split(/\r?\n/);
      const units: ExtractedUnit[] = [];
      const windowSize = 60;
      for (let i = 0; i < lines.length; i += windowSize) {
        const slice = lines
          .slice(i, i + windowSize)
          .join("\n")
          .trim();
        if (!slice) continue;
        const lineStart = i + 1;
        const lineEnd = Math.min(lines.length, i + windowSize);
        units.push({
          contentType: "text",
          content: slice,
          sourceLabel: `Lines ${lineStart}–${lineEnd}`,
          location: { kind: "structured_text", pathOrHeading: "body", lineStart, lineEnd },
        });
      }
      if (units.length === 0) {
        throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "Text file is empty.");
      }
      return {
        detectedFormat: "txt",
        category: "document",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { lineCount: lines.length },
      };
    }

    if (input.detectedFormat === "markdown") {
      const units = extractMarkdownSectionsAndTables(text);
      if (units.length === 0) {
        throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "Markdown file is empty.");
      }
      return {
        detectedFormat: "markdown",
        category: "web_data",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { sectionCount: units.length },
      };
    }

    if (input.detectedFormat === "json") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ExtractionError("CORRUPTED_JSON", "Invalid JSON syntax.");
      }
      const units: ExtractedUnit[] = [];
      summarizeJsonValue(parsed, "$", units);
      if (units.length === 0) {
        throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "JSON file contains no values.");
      }
      return {
        detectedFormat: "json",
        category: "web_data",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { unitCount: units.length },
      };
    }

    if (input.detectedFormat === "xml") {
      if (/<!ENTITY\s+/i.test(text)) {
        throw new ExtractionError(
          "UNSAFE_XML_ENTITY",
          "XML DTD ENTITY declarations are forbidden."
        );
      }
      let parsed: unknown;
      try {
        parsed = safeXmlParser.parse(text);
      } catch {
        throw new ExtractionError("CORRUPTED_XML", "Malformed XML document.");
      }
      const units: ExtractedUnit[] = [];
      summarizeJsonValue(parsed, "xml", units);
      if (units.length === 0) {
        throw new ExtractionError(
          "EMPTY_EXTRACTED_CONTENT",
          "XML file produced no extracted nodes."
        );
      }
      return {
        detectedFormat: "xml",
        category: "web_data",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { unitCount: units.length },
      };
    }

    // HTML / HTM via cheerio — strip active script/style/iframe elements first
    const $ = cheerio.load(text);
    const warnings: string[] = [];
    if ($("script").length > 0) {
      warnings.push("Stripped <script> tags during HTML text extraction.");
    }
    $("script, style, noscript, iframe, svg, template").remove();

    const units: ExtractedUnit[] = [];
    const pageTitle = normalizeLineText($("title").text()) || "HTML Document";

    $("table").each((idx, tableEl) => {
      const headers: string[] = [];
      const rows: string[][] = [];
      $(tableEl)
        .find("tr")
        .each((rowIdx, trEl) => {
          const cells: string[] = [];
          $(trEl)
            .find("th, td")
            .each((_, cellEl) => {
              cells.push(normalizeLineText($(cellEl).text()));
            });
          if (cells.length === 0) return;
          if (rowIdx === 0 && ($(trEl).find("th").length > 0 || headers.length === 0)) {
            headers.push(...cells);
          } else {
            rows.push(cells);
          }
        });
      if (headers.length > 0 || rows.length > 0) {
        const tbl: ExtractedTable = {
          caption: `${pageTitle} Table ${idx + 1}`,
          headers,
          rows,
        };
        units.push({
          contentType: "table",
          content: formatTableAsMarkdown(tbl),
          sectionTitle: pageTitle,
          sourceLabel: `${pageTitle}, Table ${idx + 1}`,
          location: { kind: "structured_text", pathOrHeading: `table[${idx + 1}]` },
          tables: [tbl],
        });
      }
      $(tableEl).remove();
    });

    const bodyText = normalizeLineText($("body").text() || $.root().text());
    if (bodyText) {
      units.unshift({
        contentType: "text",
        content: bodyText,
        sectionTitle: pageTitle,
        sourceLabel: `${pageTitle}, body`,
        location: { kind: "structured_text", pathOrHeading: "body" },
      });
    }

    if (units.length === 0) {
      throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "HTML file contains no readable text.");
    }

    return {
      detectedFormat: "html",
      category: "web_data",
      units,
      warnings,
      ocrUsed: false,
      metadata: { unitCount: units.length },
    };
  }
}
