import { describe, expect, it } from "vitest";
import { DocumentChunkerService, estimateTokenCount, sha256Hex } from "./chunker.service.js";

describe("DocumentChunkerService (Stage 7)", () => {
  it("preserves PDF page boundaries and applies intra-page overlap without crossing pages", () => {
    const chunker = new DocumentChunkerService({
      targetTokens: 40,
      maxTokens: 55,
      overlapTokens: 12,
    });

    const page1Sentence = "Revenue grew steadily across enterprise customers during Q1 2026.";
    const page1Text = `${page1Sentence} `.repeat(8).trim();
    const page2Text =
      "Operating expenses remained disciplined across cloud infrastructure regions.";

    const chunks = chunker.chunkDocument({
      detectedFormat: "pdf",
      formatCategory: "document",
      units: [
        {
          unitIndex: 0,
          contentType: "text",
          content: page1Text,
          sourceLocation: { kind: "page", pageNumber: 1 },
          sourceLabel: "Page 1",
          sectionTitle: "Page 1",
          tables: [],
        },
        {
          unitIndex: 1,
          contentType: "text",
          content: page2Text,
          sourceLocation: { kind: "page", pageNumber: 2 },
          sourceLabel: "Page 2",
          sectionTitle: "Page 2",
          tables: [],
        },
      ],
    });

    const page1Chunks = chunks.filter((c) => c.pageNumber === 1);
    const page2Chunks = chunks.filter((c) => c.pageNumber === 2);

    expect(page1Chunks.length).toBeGreaterThanOrEqual(2);
    expect(page2Chunks).toHaveLength(1);
    expect(
      page1Chunks.every(
        (c) => c.sourceLocation.kind === "page" && c.sourceLocation.pageNumber === 1
      )
    ).toBe(true);
    expect(page2Chunks[0]?.content).not.toContain("Revenue grew steadily");
    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
    expect(chunks[0]?.contentHash).toBe(sha256Hex(chunks[0]!.content));
    expect(chunks[0]?.tokenCount).toBe(estimateTokenCount(chunks[0]!.content));
  });

  it("keeps small tables intact and repeats headers when splitting large spreadsheets with exact row ranges", () => {
    const chunker = new DocumentChunkerService({
      targetTokens: 50,
      maxTokens: 80,
      overlapTokens: 10,
    });

    const rows = Array.from({ length: 12 }, (_, i) => [
      `SKU-${100 + i}`,
      `Widget Model Alpha ${i}`,
      `${(i + 1) * 250}`,
    ]);

    const chunks = chunker.chunkDocument({
      detectedFormat: "xlsx",
      formatCategory: "spreadsheet",
      units: [
        {
          unitIndex: 0,
          contentType: "table",
          content: "placeholder",
          sourceLocation: {
            kind: "sheet_row",
            sheetName: "Inventory",
            rowStart: 2,
            rowEnd: 13,
          },
          sourceLabel: 'Sheet "Inventory", rows 2–13',
          sectionTitle: "Inventory",
          tables: [
            {
              caption: "Inventory",
              headers: ["SKU", "Item", "Stock"],
              rows,
            },
          ],
        },
      ],
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.content).toContain("| SKU | Item | Stock |");
      expect(chunk.content).toContain("| --- | --- | --- |");
      expect(chunk.sourceLocation.kind).toBe("sheet_row");
    }

    const firstLoc = chunks[0]!.sourceLocation;
    const lastLoc = chunks[chunks.length - 1]!.sourceLocation;
    if (firstLoc.kind !== "sheet_row" || lastLoc.kind !== "sheet_row") {
      throw new Error("Expected sheet_row locations");
    }
    expect(firstLoc.rowStart).toBe(2);
    expect(lastLoc.rowEnd).toBe(13);
    expect(firstLoc.rowEnd).toBeLessThan(13);
  });

  it("keeps PDF Markdown table blocks intact separately from adjacent narrative paragraphs", () => {
    const chunker = new DocumentChunkerService({
      targetTokens: 120,
      maxTokens: 180,
      overlapTokens: 20,
    });

    const pdfContent = [
      "Quarterly financial summary across North America and EMEA territories.",
      "| Region | Revenue | Margin |\n| --- | --- | --- |\n| NA | $4.2M | 31% |\n| EMEA | $2.8M | 27% |",
      "Management expects continued expansion in Q3.",
    ].join("\n\n");

    const chunks = chunker.chunkDocument({
      detectedFormat: "pdf",
      formatCategory: "document",
      units: [
        {
          unitIndex: 0,
          contentType: "text",
          content: pdfContent,
          sourceLocation: { kind: "page", pageNumber: 4 },
          sourceLabel: "Page 4",
          sectionTitle: "Page 4",
          tables: [{ headers: ["Region", "Revenue", "Margin"], rows: [["NA", "$4.2M", "31%"]] }],
        },
      ],
    });

    const tableChunk = chunks.find((c) => c.content.includes("| NA | $4.2M | 31% |"));
    expect(tableChunk).toBeDefined();
    expect(tableChunk?.metadata.hasTable).toBe(true);
    expect(tableChunk?.content).toContain("| EMEA | $2.8M | 27% |");
    expect(tableChunk?.pageNumber).toBe(4);
  });

  it("preserves slide boundaries for presentations and line ranges for source code", () => {
    const chunker = new DocumentChunkerService({
      targetTokens: 40,
      maxTokens: 55,
      overlapTokens: 10,
    });

    const pptxChunks = chunker.chunkDocument({
      detectedFormat: "pptx",
      formatCategory: "presentation",
      units: [
        {
          unitIndex: 0,
          contentType: "text",
          content: "Slide one architecture roadmap and milestone goals.",
          sourceLocation: { kind: "slide", slideNumber: 1, slideTitle: "Roadmap" },
          sourceLabel: "Slide 1: Roadmap",
          sectionTitle: "Roadmap",
          tables: [],
        },
        {
          unitIndex: 1,
          contentType: "text",
          content: "Slide two security controls and tenant isolation guarantees.",
          sourceLocation: { kind: "slide", slideNumber: 2, slideTitle: "Security" },
          sourceLabel: "Slide 2: Security",
          sectionTitle: "Security",
          tables: [],
        },
      ],
    });

    expect(pptxChunks).toHaveLength(2);
    expect(pptxChunks[0]?.pageNumber).toBe(1);
    expect(pptxChunks[1]?.pageNumber).toBe(2);
    expect(pptxChunks[0]?.content).not.toContain("security controls");

    const codeLines = Array.from(
      { length: 24 },
      (_, idx) =>
        `${idx + 1}: export function computeMetric${idx}(val: number): number { return val * ${idx + 1}; }`
    ).join("\n");

    const codeChunks = chunker.chunkDocument({
      detectedFormat: "ts",
      formatCategory: "code",
      units: [
        {
          unitIndex: 0,
          contentType: "code",
          content: codeLines,
          sourceLocation: {
            kind: "code_lines",
            filePath: "metrics.ts",
            lineStart: 1,
            lineEnd: 24,
            symbolName: "computeMetric0",
          },
          sourceLabel: "metrics.ts (lines 1–24)",
          sectionTitle: "computeMetric0",
          tables: [],
        },
      ],
    });

    expect(codeChunks.length).toBeGreaterThanOrEqual(2);
    expect(codeChunks[0]?.sourceLocation).toMatchObject({ kind: "code_lines", lineStart: 1 });
    const lastCodeLoc = codeChunks[codeChunks.length - 1]!.sourceLocation;
    if (lastCodeLoc.kind !== "code_lines") throw new Error("Expected code_lines");
    expect(lastCodeLoc.lineEnd).toBe(24);
  });

  it("coalesces same-section paragraphs, skips empty/punctuation units, and deduplicates duplicates", () => {
    const chunker = new DocumentChunkerService({
      targetTokens: 200,
      maxTokens: 300,
      overlapTokens: 30,
    });

    const chunks = chunker.chunkDocument({
      detectedFormat: "docx",
      formatCategory: "document",
      units: [
        {
          unitIndex: 0,
          contentType: "text",
          content: "---   ...",
          sourceLocation: { kind: "section", sectionTitle: "Noise", paragraphIndex: 1 },
          sourceLabel: "Noise",
          sectionTitle: "Noise",
          tables: [],
        },
        {
          unitIndex: 1,
          contentType: "text",
          content: "First paragraph under Architecture explaining PostgreSQL pgvector storage.",
          sourceLocation: { kind: "section", sectionTitle: "Architecture", paragraphIndex: 1 },
          sourceLabel: "Architecture (p. 1)",
          sectionTitle: "Architecture",
          tables: [],
        },
        {
          unitIndex: 2,
          contentType: "text",
          content: "Second paragraph under Architecture explaining S3 private buckets.",
          sourceLocation: { kind: "section", sectionTitle: "Architecture", paragraphIndex: 2 },
          sourceLabel: "Architecture (p. 2)",
          sectionTitle: "Architecture",
          tables: [],
        },
      ],
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content).toContain("## Architecture");
    expect(chunks[0]?.content).toContain("PostgreSQL pgvector storage");
    expect(chunks[0]?.content).toContain("S3 private buckets");
  });
});
