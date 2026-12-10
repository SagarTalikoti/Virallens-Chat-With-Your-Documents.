import crypto from "node:crypto";
import type { ExtractedTable, ExtractedUnitContentType } from "../ingestion/types.js";
import { formatTableAsMarkdown } from "../ingestion/utils/extraction-helpers.js";
import type { FormatCategory, SourceLocation } from "@virallens/shared";

export interface ChunkingConfig {
  targetTokens: number;
  maxTokens: number;
  overlapTokens: number;
}

export const DEFAULT_CHUNKING_CONFIG: ChunkingConfig = {
  targetTokens: 450,
  maxTokens: 600,
  overlapTokens: 80,
};

export interface ChunkUnitInput {
  unitIndex: number;
  contentType: ExtractedUnitContentType;
  content: string;
  sourceLocation: SourceLocation;
  sourceLabel: string;
  sectionTitle: string | null;
  tables: ExtractedTable[];
}

export interface ChunkDocumentInput {
  detectedFormat: string;
  formatCategory: FormatCategory;
  units: readonly ChunkUnitInput[];
}

export interface GeneratedChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  contentHash: string;
  tokenCount: number;
  sourceLocation: SourceLocation;
  sourceLabel: string;
  metadata: Record<string, unknown>;
}

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export function sha256Hex(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function hasAlphanumericContent(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

function resolvePageNumber(location: SourceLocation): number {
  if (location.kind === "page") return location.pageNumber;
  if (location.kind === "slide") return location.slideNumber;
  if (location.kind === "ocr_image" && location.pageNumber) return location.pageNumber;
  return 1;
}

function getMarkdownTableHeaderOffset(lines: readonly string[]): number | null {
  if (lines.length < 2) return null;
  if (lines[0]!.trim().startsWith("|") && /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(lines[1]!.trim())) {
    return 0;
  }
  if (
    lines.length >= 3 &&
    lines[0]!.trim().startsWith("Table:") &&
    lines[1]!.trim().startsWith("|") &&
    /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(lines[2]!.trim())
  ) {
    return 1;
  }
  return null;
}

function isMarkdownTableBlock(block: string): boolean {
  const lines = block.trim().split("\n");
  return getMarkdownTableHeaderOffset(lines) !== null;
}

function takeTrailingOverlap(text: string, overlapTokens: number): string {
  if (overlapTokens <= 0) return "";
  const maxOverlapChars = overlapTokens * 4;
  if (text.length <= maxOverlapChars) {
    return text.trim();
  }
  const tail = text.slice(-maxOverlapChars);
  const boundaryIdx = tail.search(/\s+/);
  const clean = boundaryIdx >= 0 ? tail.slice(boundaryIdx).trim() : tail.trim();
  return clean;
}

function splitParagraphWithOverlap(
  text: string,
  targetTokens: number,
  maxTokens: number,
  overlapTokens: number
): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  if (estimateTokenCount(cleaned) <= maxTokens) {
    return [cleaned];
  }

  // Split first by paragraph blocks, then sentences, then word slices if needed
  const rawSegments = cleaned
    .split(/\n{2,}/)
    .flatMap((para) => {
      if (estimateTokenCount(para) <= maxTokens) return [para];
      return para.split(/(?<=[.!?])\s+/);
    })
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const chunks: string[] = [];
  let current = "";

  const pushChunk = (segment: string) => {
    const trimmed = segment.trim();
    if (trimmed && hasAlphanumericContent(trimmed)) {
      chunks.push(trimmed);
    }
  };

  for (const seg of rawSegments) {
    if (estimateTokenCount(seg) > maxTokens) {
      if (current.trim()) {
        pushChunk(current);
        current = "";
      }
      // Hard word-level split for extremely long single sentences / unwrapped lines
      const words = seg.split(/\s+/);
      let wordBuf = "";
      for (const word of words) {
        const candidate = wordBuf ? `${wordBuf} ${word}` : word;
        if (estimateTokenCount(candidate) > targetTokens && wordBuf) {
          pushChunk(wordBuf);
          const overlap = takeTrailingOverlap(wordBuf, overlapTokens);
          wordBuf = overlap ? `${overlap} ${word}` : word;
        } else {
          wordBuf = candidate;
        }
      }
      if (wordBuf.trim()) {
        current = wordBuf;
      }
      continue;
    }

    const candidate = current ? `${current}\n\n${seg}` : seg;
    if (estimateTokenCount(candidate) <= targetTokens || !current) {
      current = candidate;
    } else if (
      estimateTokenCount(candidate) <= maxTokens &&
      estimateTokenCount(current) < targetTokens * 0.6
    ) {
      current = candidate;
    } else {
      pushChunk(current);
      const overlap = takeTrailingOverlap(current, overlapTokens);
      if (overlap && estimateTokenCount(`${overlap}\n\n${seg}`) <= maxTokens) {
        current = `${overlap}\n\n${seg}`;
      } else {
        current = seg;
      }
    }
  }

  if (current.trim()) {
    pushChunk(current);
  }

  return chunks;
}

function splitMarkdownTableBlock(tableBlock: string, maxTokens: number): string[] {
  const trimmed = tableBlock.trim();
  if (estimateTokenCount(trimmed) <= maxTokens) {
    return [trimmed];
  }

  const lines = trimmed.split("\n");
  const headerIdx = getMarkdownTableHeaderOffset(lines);
  if (headerIdx === null || lines.length <= headerIdx + 2) {
    return [trimmed];
  }

  const headerLines = lines.slice(0, headerIdx + 2).join("\n");
  const dataLines = lines.slice(headerIdx + 2);
  const parts: string[] = [];
  let batch: string[] = [];

  for (const line of dataLines) {
    const candidateLines = [headerLines, ...batch, line].join("\n");
    if (batch.length > 0 && estimateTokenCount(candidateLines) > maxTokens) {
      parts.push([headerLines, ...batch].join("\n"));
      batch = [line];
    } else {
      batch.push(line);
    }
  }
  if (batch.length > 0) {
    parts.push([headerLines, ...batch].join("\n"));
  }
  return parts;
}

interface DraftChunk {
  sectionTitle: string | null;
  content: string;
  sourceLocation: SourceLocation;
  sourceLabel: string;
  metadata: Record<string, unknown>;
}

export class DocumentChunkerService {
  private readonly config: ChunkingConfig;

  constructor(config: Partial<ChunkingConfig> = {}) {
    this.config = {
      targetTokens: config.targetTokens ?? DEFAULT_CHUNKING_CONFIG.targetTokens,
      maxTokens: config.maxTokens ?? DEFAULT_CHUNKING_CONFIG.maxTokens,
      overlapTokens: config.overlapTokens ?? DEFAULT_CHUNKING_CONFIG.overlapTokens,
    };
    if (this.config.targetTokens > this.config.maxTokens) {
      throw new Error("ChunkingConfig targetTokens cannot exceed maxTokens.");
    }
    if (this.config.overlapTokens >= this.config.targetTokens) {
      throw new Error("ChunkingConfig overlapTokens must be less than targetTokens.");
    }
  }

  chunkDocument(input: ChunkDocumentInput): GeneratedChunk[] {
    const drafts: DraftChunk[] = [];
    const { units, detectedFormat, formatCategory } = input;

    let idx = 0;
    while (idx < units.length) {
      const unit = units[idx]!;

      // Group adjacent narrative prose paragraphs that share the exact same section heading
      if (
        unit.contentType === "text" &&
        unit.tables.length === 0 &&
        (unit.sourceLocation.kind === "section" || unit.sourceLocation.kind === "structured_text")
      ) {
        const sectionKey = unit.sectionTitle ?? "";
        const locKind = unit.sourceLocation.kind;
        const grouped: ChunkUnitInput[] = [unit];
        idx += 1;

        while (idx < units.length) {
          const next = units[idx]!;
          if (
            next.contentType === "text" &&
            next.tables.length === 0 &&
            next.sourceLocation.kind === locKind &&
            (next.sectionTitle ?? "") === sectionKey
          ) {
            grouped.push(next);
            idx += 1;
          } else {
            break;
          }
        }

        this.chunkGroupedProseUnits(grouped, detectedFormat, formatCategory, drafts);
        continue;
      }

      this.chunkSingleUnit(unit, detectedFormat, formatCategory, drafts);
      idx += 1;
    }

    // Deduplicate identical (contentHash, sourceLocation) chunks & filter empty content
    const seenKeys = new Set<string>();
    const results: GeneratedChunk[] = [];

    for (const draft of drafts) {
      const normalized = draft.content.trim();
      if (!normalized || !hasAlphanumericContent(normalized)) {
        continue;
      }
      const contentHash = sha256Hex(normalized);
      const dedupeKey = `${contentHash}::${JSON.stringify(draft.sourceLocation)}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      results.push({
        chunkIndex: results.length,
        pageNumber: resolvePageNumber(draft.sourceLocation),
        sectionTitle: draft.sectionTitle,
        content: normalized,
        contentHash,
        tokenCount: estimateTokenCount(normalized),
        sourceLocation: draft.sourceLocation,
        sourceLabel: draft.sourceLabel,
        metadata: draft.metadata,
      });
    }

    return results;
  }

  private chunkGroupedProseUnits(
    grouped: readonly ChunkUnitInput[],
    detectedFormat: string,
    formatCategory: FormatCategory,
    drafts: DraftChunk[]
  ): void {
    const first = grouped[0]!;
    const sectionTitle = first.sectionTitle;
    const rawCombined = grouped
      .map((u) => u.content.trim())
      .filter((t) => t.length > 0)
      .join("\n\n");

    if (!rawCombined || !hasAlphanumericContent(rawCombined)) return;

    const shouldPrefixHeading =
      Boolean(sectionTitle) &&
      sectionTitle !== "Document" &&
      !rawCombined.toLowerCase().startsWith(sectionTitle!.toLowerCase());

    const parts = splitParagraphWithOverlap(
      rawCombined,
      this.config.targetTokens,
      this.config.maxTokens,
      this.config.overlapTokens
    );

    const unitIndexes = grouped.map((u) => u.unitIndex);
    const label =
      grouped.length === 1
        ? first.sourceLabel
        : `${first.sourceLabel}–${grouped[grouped.length - 1]!.unitIndex + 1}`;

    for (const part of parts) {
      if (!hasAlphanumericContent(part)) continue;
      const content = shouldPrefixHeading ? `## ${sectionTitle!}\n\n${part}` : part;
      drafts.push({
        sectionTitle,
        content,
        sourceLocation: first.sourceLocation,
        sourceLabel: label,
        metadata: {
          detectedFormat,
          formatCategory,
          unitIndexes,
          contentTypes: ["text"],
          hasTable: false,
        },
      });
    }
  }

  private chunkSingleUnit(
    unit: ChunkUnitInput,
    detectedFormat: string,
    formatCategory: FormatCategory,
    drafts: DraftChunk[]
  ): void {
    const trimmed = unit.content.trim();
    if (!trimmed) return;

    // 1. Structured tables (spreadsheets, DOCX/ODT/HTML/JSON tables)
    if (unit.contentType === "table" && unit.tables.length > 0) {
      this.chunkStructuredTables(unit, detectedFormat, formatCategory, drafts);
      return;
    }

    // 2. Source code units with line-accurate splitting and overlap
    if (unit.contentType === "code" && unit.sourceLocation.kind === "code_lines") {
      this.chunkCodeUnit(unit, unit.sourceLocation, detectedFormat, formatCategory, drafts);
      return;
    }

    // 3. Page / slide / email / OCR units (keep boundary strict; preserve embedded Markdown tables)
    const blocks = trimmed
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter((b) => b.length > 0);

    let narrativeBuffer: string[] = [];

    const flushNarrative = () => {
      if (narrativeBuffer.length === 0) return;
      const joined = narrativeBuffer.join("\n\n");
      narrativeBuffer = [];
      const parts = splitParagraphWithOverlap(
        joined,
        this.config.targetTokens,
        this.config.maxTokens,
        this.config.overlapTokens
      );
      for (const part of parts) {
        drafts.push({
          sectionTitle: unit.sectionTitle,
          content: part,
          sourceLocation: unit.sourceLocation,
          sourceLabel: unit.sourceLabel,
          metadata: {
            detectedFormat,
            formatCategory,
            unitIndexes: [unit.unitIndex],
            contentTypes: [unit.contentType],
            hasTable: false,
          },
        });
      }
    };

    for (const block of blocks) {
      if (isMarkdownTableBlock(block)) {
        flushNarrative();
        const tableParts = splitMarkdownTableBlock(block, this.config.maxTokens);
        for (const tablePart of tableParts) {
          drafts.push({
            sectionTitle: unit.sectionTitle,
            content: tablePart,
            sourceLocation: unit.sourceLocation,
            sourceLabel: unit.sourceLabel,
            metadata: {
              detectedFormat,
              formatCategory,
              unitIndexes: [unit.unitIndex],
              contentTypes: [unit.contentType, "table"],
              hasTable: true,
            },
          });
        }
      } else {
        narrativeBuffer.push(block);
      }
    }

    flushNarrative();
  }

  private chunkStructuredTables(
    unit: ChunkUnitInput,
    detectedFormat: string,
    formatCategory: FormatCategory,
    drafts: DraftChunk[]
  ): void {
    for (const table of unit.tables) {
      const fullMarkdown = formatTableAsMarkdown(table);
      if (estimateTokenCount(fullMarkdown) <= this.config.maxTokens || table.rows.length <= 1) {
        drafts.push({
          sectionTitle: unit.sectionTitle ?? table.caption ?? null,
          content: fullMarkdown,
          sourceLocation: unit.sourceLocation,
          sourceLabel: unit.sourceLabel,
          metadata: {
            detectedFormat,
            formatCategory,
            unitIndexes: [unit.unitIndex],
            contentTypes: ["table"],
            hasTable: true,
            tableHeaders: table.headers,
            ...(table.caption ? { caption: table.caption } : {}),
          },
        });
        continue;
      }

      // Split large table by complete rows while preserving header row & exact sheet row offsets
      let batchStart = 0;
      while (batchStart < table.rows.length) {
        const batchRows: string[][] = [];
        let cursor = batchStart;

        while (cursor < table.rows.length) {
          const candidateRows = [...batchRows, table.rows[cursor]!];
          const candidateMd = formatTableAsMarkdown({
            caption: table.caption,
            headers: table.headers,
            rows: candidateRows,
          });
          if (batchRows.length > 0 && estimateTokenCount(candidateMd) > this.config.maxTokens) {
            break;
          }
          batchRows.push(table.rows[cursor]!);
          cursor += 1;
        }

        const chunkLocation: SourceLocation =
          unit.sourceLocation.kind === "sheet_row"
            ? {
                kind: "sheet_row",
                sheetName: unit.sourceLocation.sheetName,
                rowStart: unit.sourceLocation.rowStart + batchStart,
                rowEnd: unit.sourceLocation.rowStart + cursor - 1,
              }
            : unit.sourceLocation;

        const chunkLabel =
          chunkLocation.kind === "sheet_row"
            ? `Sheet "${chunkLocation.sheetName}", rows ${chunkLocation.rowStart}–${chunkLocation.rowEnd}`
            : unit.sourceLabel;

        drafts.push({
          sectionTitle: unit.sectionTitle ?? table.caption ?? null,
          content: formatTableAsMarkdown({
            caption: table.caption,
            headers: table.headers,
            rows: batchRows,
          }),
          sourceLocation: chunkLocation,
          sourceLabel: chunkLabel,
          metadata: {
            detectedFormat,
            formatCategory,
            unitIndexes: [unit.unitIndex],
            contentTypes: ["table"],
            hasTable: true,
            tableHeaders: table.headers,
            rowCount: batchRows.length,
            ...(table.caption ? { caption: table.caption } : {}),
          },
        });

        batchStart = cursor;
      }
    }
  }

  private chunkCodeUnit(
    unit: ChunkUnitInput,
    baseLoc: Extract<SourceLocation, { kind: "code_lines" }>,
    detectedFormat: string,
    formatCategory: FormatCategory,
    drafts: DraftChunk[]
  ): void {
    const lines = unit.content.split("\n");
    if (lines.length === 0) return;

    const lineNumberForOffset = (idx: number): number => {
      const m = /^(\d+):/.exec(lines[idx] ?? "");
      return m ? Number(m[1]) : baseLoc.lineStart + idx;
    };

    if (estimateTokenCount(unit.content) <= this.config.maxTokens) {
      drafts.push({
        sectionTitle: unit.sectionTitle,
        content: unit.content.trim(),
        sourceLocation: baseLoc,
        sourceLabel: unit.sourceLabel,
        metadata: {
          detectedFormat,
          formatCategory,
          unitIndexes: [unit.unitIndex],
          contentTypes: ["code"],
          hasTable: false,
        },
      });
      return;
    }

    let startIdx = 0;
    while (startIdx < lines.length) {
      let endIdx = startIdx;
      let acc = "";
      let lastBlankBoundary = -1;

      while (endIdx < lines.length) {
        const line = lines[endIdx]!;
        const candidate = acc ? `${acc}\n${line}` : line;
        if (endIdx > startIdx && estimateTokenCount(candidate) > this.config.maxTokens) {
          break;
        }
        acc = candidate;
        if (
          line.replace(/^\d+:\s*/, "").trim() === "" &&
          estimateTokenCount(acc) >= this.config.targetTokens * 0.65
        ) {
          lastBlankBoundary = endIdx;
        }
        endIdx += 1;
      }

      if (lastBlankBoundary > startIdx && endIdx < lines.length) {
        endIdx = lastBlankBoundary + 1;
      }

      const sliceText = lines.slice(startIdx, endIdx).join("\n").trim();
      const lineStart = lineNumberForOffset(startIdx);
      const lineEnd = lineNumberForOffset(Math.max(startIdx, endIdx - 1));

      if (sliceText && hasAlphanumericContent(sliceText)) {
        const loc: SourceLocation = {
          kind: "code_lines",
          filePath: baseLoc.filePath,
          lineStart,
          lineEnd,
          ...(baseLoc.symbolName ? { symbolName: baseLoc.symbolName } : {}),
        };
        drafts.push({
          sectionTitle: unit.sectionTitle,
          content: sliceText,
          sourceLocation: loc,
          sourceLabel: `${baseLoc.filePath} (lines ${lineStart}–${lineEnd})`,
          metadata: {
            detectedFormat,
            formatCategory,
            unitIndexes: [unit.unitIndex],
            contentTypes: ["code"],
            hasTable: false,
          },
        });
      }

      if (endIdx >= lines.length) break;

      // Step back a few lines for overlap if configured
      let overlapLines = 0;
      let overlapChars = 0;
      const maxOverlapChars = this.config.overlapTokens * 4;
      while (endIdx - 1 - overlapLines > startIdx && overlapChars < maxOverlapChars) {
        overlapChars += (lines[endIdx - 1 - overlapLines]?.length ?? 0) + 1;
        overlapLines += 1;
      }
      const nextStart = endIdx - overlapLines;
      startIdx = nextStart > startIdx ? nextStart : endIdx;
    }
  }
}
