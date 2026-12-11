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
  readZipMatchingEntries,
  streamToBoundedBuffer,
} from "../utils/extraction-helpers.js";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  preserveOrder: true,
  processEntities: false,
  parseTagValue: false,
  trimValues: false,
});

type OrderedXmlNode = Record<string, unknown>;

function collectTextFromOrderedNodes(nodes: unknown): string {
  if (!Array.isArray(nodes)) return "";
  let out = "";
  for (const item of nodes) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as OrderedXmlNode;
    const rawText = rec["#text"];
    if (
      typeof rawText === "string" ||
      typeof rawText === "number" ||
      typeof rawText === "boolean"
    ) {
      out += String(rawText);
      continue;
    }
    for (const [key, val] of Object.entries(rec)) {
      if (key === ":@" || key === "#text") continue;
      if (key === "w:tab" || key === "text:tab") {
        out += "\t";
      } else if (key === "w:br" || key === "text:line-break" || key === "a:br") {
        out += "\n";
      } else {
        out += collectTextFromOrderedNodes(val);
      }
    }
  }
  return out;
}

function getAttr(node: OrderedXmlNode, attrName: string): string | undefined {
  const attrs = node[":@"] as Record<string, unknown> | undefined;
  const val = attrs?.[attrName];
  return typeof val === "string" ? val : undefined;
}

function findChildTag(children: unknown[], tagName: string): OrderedXmlNode | undefined {
  for (const c of children) {
    if (typeof c === "object" && c !== null && tagName in (c as OrderedXmlNode)) {
      return c as OrderedXmlNode;
    }
  }
  return undefined;
}

function parseDocxDocumentXml(xmlText: string): {
  units: ExtractedUnit[];
  warnings: string[];
} {
  const parsed = xmlParser.parse(xmlText) as OrderedXmlNode[];
  const docNode = findChildTag(parsed, "w:document");
  const docChildren = (docNode?.["w:document"] as OrderedXmlNode[] | undefined) ?? [];
  const bodyNode = findChildTag(docChildren, "w:body");
  const bodyChildren = (bodyNode?.["w:body"] as OrderedXmlNode[] | undefined) ?? [];

  const units: ExtractedUnit[] = [];
  const warnings: string[] = [];
  let currentSection = "Document";
  let paragraphCounter = 0;

  for (const node of bodyChildren) {
    if ("w:p" in node) {
      const pNodes = node["w:p"] as OrderedXmlNode[];
      const pPr = findChildTag(pNodes, "w:pPr");
      const pPrChildren = (pPr?.["w:pPr"] as OrderedXmlNode[] | undefined) ?? [];
      const pStyle = findChildTag(pPrChildren, "w:pStyle");
      const styleVal = pStyle ? getAttr(pStyle, "@_w:val") : undefined;

      const text = normalizeLineText(collectTextFromOrderedNodes(pNodes));
      if (!text) continue;
      paragraphCounter += 1;

      if (styleVal && /heading|title/i.test(styleVal)) {
        currentSection = text.slice(0, 140);
      }

      units.push({
        contentType: "text",
        content: text,
        sectionTitle: currentSection,
        sourceLabel: `${currentSection}, ¶${paragraphCounter}`,
        location: {
          kind: "section",
          sectionTitle: currentSection,
          paragraphIndex: paragraphCounter,
        },
      });
    } else if ("w:tbl" in node) {
      const tblNodes = node["w:tbl"] as OrderedXmlNode[];
      const rows: string[][] = [];
      for (const trNode of tblNodes) {
        if (!("w:tr" in trNode)) continue;
        const trChildren = trNode["w:tr"] as OrderedXmlNode[];
        const cells: string[] = [];
        for (const tcNode of trChildren) {
          if (!("w:tc" in tcNode)) continue;
          const cellText = normalizeLineText(collectTextFromOrderedNodes(tcNode["w:tc"]));
          cells.push(cellText);
        }
        if (cells.some((c) => c.length > 0)) {
          rows.push(cells);
        }
      }
      if (rows.length > 0) {
        const headers = rows[0] ?? [];
        const dataRows = rows.slice(1);
        const table: ExtractedTable = {
          caption: currentSection,
          headers,
          rows: dataRows,
        };
        paragraphCounter += 1;
        units.push({
          contentType: "table",
          content: formatTableAsMarkdown(table),
          sectionTitle: currentSection,
          sourceLabel: `${currentSection}, Table (¶${paragraphCounter})`,
          location: {
            kind: "section",
            sectionTitle: currentSection,
            paragraphIndex: paragraphCounter,
          },
          tables: [table],
        });
      }
    }
  }

  return { units, warnings };
}

function parseOdfTableNode(tableNodes: OrderedXmlNode[], caption?: string): ExtractedTable | null {
  const rows: string[][] = [];
  for (const node of tableNodes) {
    if (!("table:table-row" in node)) continue;
    const rowChildren = node["table:table-row"] as OrderedXmlNode[];
    const cells: string[] = [];
    for (const cellNode of rowChildren) {
      if (!("table:table-cell" in cellNode)) continue;
      const repeatRaw = getAttr(cellNode, "@_table:number-columns-repeated");
      const repeatCount = repeatRaw ? Math.min(Number(repeatRaw) || 1, 50) : 1;
      const cellText = normalizeLineText(collectTextFromOrderedNodes(cellNode["table:table-cell"]));
      if (repeatCount > 1 && cellText === "" && cells.length > 10) {
        break;
      }
      for (let i = 0; i < repeatCount; i++) {
        cells.push(cellText);
      }
    }
    while (cells.length > 0 && cells[cells.length - 1] === "") {
      cells.pop();
    }
    if (cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  }
  if (rows.length === 0) return null;
  return {
    caption,
    headers: rows[0] ?? [],
    rows: rows.slice(1),
  };
}

function parseOdtContentXml(xmlText: string): ExtractedUnit[] {
  const parsed = xmlParser.parse(xmlText) as OrderedXmlNode[];
  const docNode = findChildTag(parsed, "office:document-content");
  const docChildren = (docNode?.["office:document-content"] as OrderedXmlNode[] | undefined) ?? [];
  const bodyNode = findChildTag(docChildren, "office:body");
  const bodyChildren = (bodyNode?.["office:body"] as OrderedXmlNode[] | undefined) ?? [];
  const textNode = findChildTag(bodyChildren, "office:text");
  const textChildren = (textNode?.["office:text"] as OrderedXmlNode[] | undefined) ?? [];

  const units: ExtractedUnit[] = [];
  let currentSection = "Document";
  let paraIdx = 0;

  const visitNodes = (nodes: OrderedXmlNode[]) => {
    for (const node of nodes) {
      if ("text:h" in node) {
        const heading = normalizeLineText(collectTextFromOrderedNodes(node["text:h"]));
        if (heading) {
          currentSection = heading.slice(0, 140);
          paraIdx += 1;
          units.push({
            contentType: "text",
            content: heading,
            sectionTitle: currentSection,
            sourceLabel: `${currentSection}, ¶${paraIdx}`,
            location: { kind: "section", sectionTitle: currentSection, paragraphIndex: paraIdx },
          });
        }
        continue;
      }
      if ("text:p" in node) {
        const para = normalizeLineText(collectTextFromOrderedNodes(node["text:p"]));
        if (para) {
          paraIdx += 1;
          units.push({
            contentType: "text",
            content: para,
            sectionTitle: currentSection,
            sourceLabel: `${currentSection}, ¶${paraIdx}`,
            location: { kind: "section", sectionTitle: currentSection, paragraphIndex: paraIdx },
          });
        }
        continue;
      }
      if ("table:table" in node) {
        const table = parseOdfTableNode(node["table:table"] as OrderedXmlNode[], currentSection);
        if (table) {
          paraIdx += 1;
          units.push({
            contentType: "table",
            content: formatTableAsMarkdown(table),
            sectionTitle: currentSection,
            sourceLabel: `${currentSection}, Table (¶${paraIdx})`,
            location: { kind: "section", sectionTitle: currentSection, paragraphIndex: paraIdx },
            tables: [table],
          });
        }
        continue;
      }
      for (const [k, v] of Object.entries(node)) {
        if (k === ":@" || k === "#text" || !Array.isArray(v)) continue;
        visitNodes(v as OrderedXmlNode[]);
      }
    }
  };

  visitNodes(textChildren);
  return units;
}

const ODS_ROWS_PER_UNIT = 50;

function parseOdsContentXml(xmlText: string, maxSheets: number): ExtractedUnit[] {
  const parsed = xmlParser.parse(xmlText) as OrderedXmlNode[];
  const docNode = findChildTag(parsed, "office:document-content");
  const docChildren = (docNode?.["office:document-content"] as OrderedXmlNode[] | undefined) ?? [];
  const bodyNode = findChildTag(docChildren, "office:body");
  const bodyChildren = (bodyNode?.["office:body"] as OrderedXmlNode[] | undefined) ?? [];
  const sheetContainer = findChildTag(bodyChildren, "office:spreadsheet");
  const sheetNodes = (sheetContainer?.["office:spreadsheet"] as OrderedXmlNode[] | undefined) ?? [];

  const units: ExtractedUnit[] = [];
  let sheetCount = 0;

  for (const node of sheetNodes) {
    if (!("table:table" in node)) continue;
    sheetCount += 1;
    if (sheetCount > maxSheets) {
      throw new ExtractionError(
        "SPREADSHEET_SHEET_LIMIT_EXCEEDED",
        `Spreadsheet exceeds maximum allowed sheet limit (${maxSheets}).`
      );
    }
    const sheetName = getAttr(node, "@_table:name") ?? `Sheet ${sheetCount}`;
    const fullTable = parseOdfTableNode(node["table:table"] as OrderedXmlNode[], sheetName);
    if (!fullTable) continue;

    if (fullTable.rows.length === 0) {
      units.push({
        contentType: "table",
        content: formatTableAsMarkdown(fullTable),
        sectionTitle: sheetName,
        sourceLabel: `Sheet "${sheetName}", row 1`,
        location: {
          kind: "sheet_row",
          sheetName,
          rowStart: 1,
          rowEnd: 1,
        },
        tables: [fullTable],
      });
      continue;
    }

    for (let offset = 0; offset < fullTable.rows.length; offset += ODS_ROWS_PER_UNIT) {
      const sliceRows = fullTable.rows.slice(offset, offset + ODS_ROWS_PER_UNIT);
      const rowStart = offset === 0 ? 1 : offset + 2;
      const rowEnd = offset + sliceRows.length + 1;
      const sliceTable: ExtractedTable = {
        caption: sheetName,
        headers: fullTable.headers,
        rows: sliceRows,
      };
      units.push({
        contentType: "table",
        content: formatTableAsMarkdown(sliceTable),
        sectionTitle: sheetName,
        sourceLabel: `Sheet "${sheetName}", rows ${rowStart}–${rowEnd}`,
        location: {
          kind: "sheet_row",
          sheetName,
          rowStart,
          rowEnd,
        },
        tables: [sliceTable],
      });
    }
  }
  return units;
}

function collectPptxSlideContent(slideXml: string): {
  paragraphs: string[];
  tables: ExtractedTable[];
} {
  const parsed = xmlParser.parse(slideXml) as OrderedXmlNode[];
  const paragraphs: string[] = [];
  const tables: ExtractedTable[] = [];

  const walk = (nodes: unknown[]) => {
    for (const n of nodes) {
      if (typeof n !== "object" || n === null) continue;
      const rec = n as OrderedXmlNode;
      if ("a:tbl" in rec && Array.isArray(rec["a:tbl"])) {
        const rows: string[][] = [];
        for (const rowNode of rec["a:tbl"] as OrderedXmlNode[]) {
          if (!("a:tr" in rowNode)) continue;
          const cells: string[] = [];
          for (const cellNode of rowNode["a:tr"] as OrderedXmlNode[]) {
            if (!("a:tc" in cellNode)) continue;
            cells.push(normalizeLineText(collectTextFromOrderedNodes(cellNode["a:tc"])));
          }
          if (cells.some((c) => c.length > 0)) rows.push(cells);
        }
        if (rows.length > 0) {
          tables.push({ headers: rows[0] ?? [], rows: rows.slice(1) });
        }
        continue;
      }
      if ("a:p" in rec) {
        const text = normalizeLineText(collectTextFromOrderedNodes(rec["a:p"]));
        if (text) paragraphs.push(text);
        continue;
      }
      for (const [k, v] of Object.entries(rec)) {
        if (k === ":@" || k === "#text") continue;
        if (Array.isArray(v)) walk(v);
      }
    }
  };
  walk(parsed);
  return { paragraphs, tables };
}

function parseOdpContentXml(xmlText: string, maxSlides: number): ExtractedUnit[] {
  const parsed = xmlParser.parse(xmlText) as OrderedXmlNode[];
  const docNode = findChildTag(parsed, "office:document-content");
  const docChildren = (docNode?.["office:document-content"] as OrderedXmlNode[] | undefined) ?? [];
  const bodyNode = findChildTag(docChildren, "office:body");
  const bodyChildren = (bodyNode?.["office:body"] as OrderedXmlNode[] | undefined) ?? [];
  const presNode = findChildTag(bodyChildren, "office:presentation");
  const presChildren = (presNode?.["office:presentation"] as OrderedXmlNode[] | undefined) ?? [];

  const units: ExtractedUnit[] = [];
  let slideNumber = 0;

  for (const node of presChildren) {
    if (!("draw:page" in node)) continue;
    slideNumber += 1;
    if (slideNumber > maxSlides) {
      throw new ExtractionError(
        "PRESENTATION_SLIDE_LIMIT_EXCEEDED",
        `Presentation exceeds maximum allowed slide limit (${maxSlides}).`
      );
    }
    const pageChildren = node["draw:page"] as OrderedXmlNode[];
    const slideTitle = getAttr(node, "@_draw:name");
    const tables: ExtractedTable[] = [];
    const textParts: string[] = [];

    const walk = (nodes: OrderedXmlNode[]) => {
      for (const child of nodes) {
        if ("table:table" in child) {
          const tbl = parseOdfTableNode(
            child["table:table"] as OrderedXmlNode[],
            `Slide ${slideNumber}`
          );
          if (tbl) {
            tables.push(tbl);
            textParts.push(formatTableAsMarkdown(tbl));
          }
        } else if ("text:p" in child || "text:h" in child) {
          const t = normalizeLineText(
            collectTextFromOrderedNodes(child["text:p"] ?? child["text:h"])
          );
          if (t) textParts.push(t);
        } else {
          for (const [k, v] of Object.entries(child)) {
            if (k !== ":@" && k !== "#text" && Array.isArray(v)) {
              walk(v as OrderedXmlNode[]);
            }
          }
        }
      }
    };
    walk(pageChildren);

    const content = textParts.join("\n\n").trim();
    if (content) {
      units.push({
        contentType: tables.length > 0 && content.startsWith("|") ? "table" : "text",
        content,
        sectionTitle: slideTitle ?? `Slide ${slideNumber}`,
        sourceLabel: `Slide ${slideNumber}`,
        location: {
          kind: "slide",
          slideNumber,
          ...(slideTitle ? { slideTitle } : {}),
        },
        ...(tables.length > 0 ? { tables } : {}),
      });
    }
  }
  return units;
}

export class OoxmlOdfExtractor implements FormatExtractor {
  public readonly extractorName = "ooxml-odf-extractor";
  public readonly supportedFormats = ["docx", "odt", "ods", "pptx", "odp"] as const;

  canHandle(detectedFormat: string): boolean {
    return (this.supportedFormats as readonly string[]).includes(detectedFormat);
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);

    if (input.detectedFormat === "docx") {
      const entries = await readZipMatchingEntries(
        buffer,
        input.limits,
        (name) => name === "word/document.xml"
      );
      const docXml = entries.get("word/document.xml")?.toString("utf8");
      if (!docXml) {
        throw new ExtractionError("CORRUPTED_DOCX", "DOCX archive is missing word/document.xml.");
      }
      const { units, warnings } = parseDocxDocumentXml(docXml);
      if (units.length === 0) {
        throw new ExtractionError(
          "EMPTY_EXTRACTED_CONTENT",
          "DOCX document contains no readable text."
        );
      }
      return {
        detectedFormat: "docx",
        category: "document",
        units,
        warnings,
        ocrUsed: false,
        metadata: { unitCount: units.length },
      };
    }

    if (input.detectedFormat === "odt") {
      const entries = await readZipMatchingEntries(
        buffer,
        input.limits,
        (name) => name === "content.xml"
      );
      const xml = entries.get("content.xml")?.toString("utf8");
      if (!xml) {
        throw new ExtractionError("CORRUPTED_ODT", "ODT archive is missing content.xml.");
      }
      const units = parseOdtContentXml(xml);
      if (units.length === 0) {
        throw new ExtractionError(
          "EMPTY_EXTRACTED_CONTENT",
          "ODT document contains no readable text."
        );
      }
      return {
        detectedFormat: "odt",
        category: "document",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { unitCount: units.length },
      };
    }

    if (input.detectedFormat === "ods") {
      const entries = await readZipMatchingEntries(
        buffer,
        input.limits,
        (name) => name === "content.xml"
      );
      const xml = entries.get("content.xml")?.toString("utf8");
      if (!xml) {
        throw new ExtractionError("CORRUPTED_ODS", "ODS spreadsheet is missing content.xml.");
      }
      const units = parseOdsContentXml(xml, input.limits.maxSpreadsheetSheets);
      if (units.length === 0) {
        throw new ExtractionError(
          "EMPTY_EXTRACTED_CONTENT",
          "ODS spreadsheet has no non-empty rows."
        );
      }
      return {
        detectedFormat: "ods",
        category: "spreadsheet",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { sheetCount: units.length },
      };
    }

    if (input.detectedFormat === "pptx") {
      const entries = await readZipMatchingEntries(buffer, input.limits, (name) =>
        /^ppt\/slides\/slide\d+\.xml$/i.test(name)
      );
      const slideNames = [...entries.keys()].sort((a, b) => {
        const numA = Number(/slide(\d+)\.xml/i.exec(a)?.[1] ?? 0);
        const numB = Number(/slide(\d+)\.xml/i.exec(b)?.[1] ?? 0);
        return numA - numB;
      });
      if (slideNames.length === 0) {
        throw new ExtractionError(
          "CORRUPTED_PPTX",
          "PPTX presentation contains no slide XML files."
        );
      }
      if (slideNames.length > input.limits.maxPresentationSlides) {
        throw new ExtractionError(
          "PRESENTATION_SLIDE_LIMIT_EXCEEDED",
          `Presentation has ${slideNames.length} slides, exceeding limit of ${input.limits.maxPresentationSlides}.`
        );
      }

      const units: ExtractedUnit[] = [];
      for (const slideName of slideNames) {
        const slideNumber = Number(/slide(\d+)\.xml/i.exec(slideName)?.[1] ?? 0);
        const xml = entries.get(slideName)?.toString("utf8") ?? "";
        const { paragraphs, tables } = collectPptxSlideContent(xml);
        const parts: string[] = [...paragraphs, ...tables.map(formatTableAsMarkdown)];
        const content = parts.join("\n\n").trim();
        if (!content) continue;

        const slideTitle = paragraphs[0]?.slice(0, 140);
        units.push({
          contentType: tables.length > 0 && paragraphs.length === 0 ? "table" : "text",
          content,
          sectionTitle: slideTitle ?? `Slide ${slideNumber}`,
          sourceLabel: `Slide ${slideNumber}`,
          location: {
            kind: "slide",
            slideNumber,
            ...(slideTitle ? { slideTitle } : {}),
          },
          ...(tables.length > 0 ? { tables } : {}),
        });
      }

      if (units.length === 0) {
        throw new ExtractionError(
          "EMPTY_EXTRACTED_CONTENT",
          "PPTX slides contain no extractable text or tables."
        );
      }

      return {
        detectedFormat: "pptx",
        category: "presentation",
        units,
        warnings: [],
        ocrUsed: false,
        metadata: { slideCount: slideNames.length },
      };
    }

    // ODP
    const entries = await readZipMatchingEntries(
      buffer,
      input.limits,
      (name) => name === "content.xml"
    );
    const xml = entries.get("content.xml")?.toString("utf8");
    if (!xml) {
      throw new ExtractionError("CORRUPTED_ODP", "ODP presentation is missing content.xml.");
    }
    const units = parseOdpContentXml(xml, input.limits.maxPresentationSlides);
    if (units.length === 0) {
      throw new ExtractionError(
        "EMPTY_EXTRACTED_CONTENT",
        "ODP presentation has no readable slides."
      );
    }
    return {
      detectedFormat: "odp",
      category: "presentation",
      units,
      warnings: [],
      ocrUsed: false,
      metadata: { slideCount: units.length },
    };
  }
}
