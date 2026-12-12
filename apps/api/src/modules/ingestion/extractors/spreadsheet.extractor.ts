import { parse as parseCsv } from "csv-parse/sync";
import ExcelJS from "exceljs";
import {
  ExtractionError,
  type ExtractedTable,
  type ExtractedUnit,
  type ExtractionResult,
  type ExtractorInput,
  type FormatExtractor,
} from "../types.js";
import { formatTableAsMarkdown, streamToBoundedBuffer } from "../utils/extraction-helpers.js";

const ROWS_PER_UNIT = 50;

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (typeof val === "object") {
    if ("result" in val && val.result !== undefined) {
      const res = val.result;
      if (typeof res === "string" || typeof res === "number" || typeof res === "boolean") {
        return String(res).trim();
      }
      if (res instanceof Date) {
        return res.toISOString();
      }
      if (typeof res === "object" && res !== null && "error" in res) {
        return "";
      }
      return JSON.stringify(res);
    }
    if ("text" in val && typeof val.text === "string") {
      return val.text.trim();
    }
    if ("richText" in val && Array.isArray(val.richText)) {
      return val.richText
        .map((r) => r.text)
        .join("")
        .trim();
    }
  }
  return "";
}

function buildSheetUnits(
  sheetName: string,
  allRows: string[][],
  warnings: string[]
): ExtractedUnit[] {
  const nonEmptyRows = allRows.filter((row) => row.some((c) => c.trim().length > 0));
  if (nonEmptyRows.length === 0) {
    warnings.push(`Sheet "${sheetName}" contained no non-empty rows.`);
    return [];
  }

  const headers = nonEmptyRows[0] ?? [];
  const dataRows = nonEmptyRows.slice(1);
  if (dataRows.length === 0) {
    const table: ExtractedTable = { caption: sheetName, headers, rows: [] };
    return [
      {
        contentType: "table",
        content: formatTableAsMarkdown(table),
        sectionTitle: sheetName,
        sourceLabel: `Sheet "${sheetName}", row 1`,
        location: { kind: "sheet_row", sheetName, rowStart: 1, rowEnd: 1 },
        tables: [table],
      },
    ];
  }

  const units: ExtractedUnit[] = [];
  for (let offset = 0; offset < dataRows.length; offset += ROWS_PER_UNIT) {
    const slice = dataRows.slice(offset, offset + ROWS_PER_UNIT);
    const rowStart = offset + 2; // 1-based data row (row 1 is header)
    const rowEnd = rowStart + slice.length - 1;
    const table: ExtractedTable = {
      caption: sheetName,
      headers,
      rows: slice,
    };
    units.push({
      contentType: "table",
      content: formatTableAsMarkdown(table),
      sectionTitle: sheetName,
      sourceLabel: `Sheet "${sheetName}", rows ${rowStart}–${rowEnd}`,
      location: {
        kind: "sheet_row",
        sheetName,
        rowStart,
        rowEnd,
      },
      tables: [table],
    });
  }
  return units;
}

export class SpreadsheetExtractor implements FormatExtractor {
  public readonly extractorName = "spreadsheet-extractor";
  public readonly supportedFormats = ["xlsx", "csv"] as const;

  canHandle(detectedFormat: string): boolean {
    return (this.supportedFormats as readonly string[]).includes(detectedFormat);
  }

  async extract(input: ExtractorInput): Promise<ExtractionResult> {
    const buffer = await streamToBoundedBuffer(input.stream, input.limits.maxFileSizeBytes);
    const warnings: string[] = [];

    if (input.detectedFormat === "csv") {
      let rows: string[][];
      try {
        rows = parseCsv(buffer.toString("utf8"), {
          bom: true,
          relax_column_count: true,
          skip_empty_lines: true,
        });
      } catch {
        throw new ExtractionError("CORRUPTED_CSV", "Unable to parse CSV rows.");
      }

      const units = buildSheetUnits("CSV", rows, warnings);
      if (units.length === 0) {
        throw new ExtractionError("EMPTY_EXTRACTED_CONTENT", "CSV file contains no rows.");
      }

      return {
        detectedFormat: "csv",
        category: "spreadsheet",
        units,
        warnings,
        ocrUsed: false,
        metadata: { rowCount: rows.length },
      };
    }

    // XLSX via ExcelJS
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw new ExtractionError("CORRUPTED_XLSX", "Unable to open XLSX workbook.");
    }

    if (workbook.worksheets.length > input.limits.maxSpreadsheetSheets) {
      throw new ExtractionError(
        "SPREADSHEET_SHEET_LIMIT_EXCEEDED",
        `Workbook has ${workbook.worksheets.length} sheets, exceeding limit of ${input.limits.maxSpreadsheetSheets}.`
      );
    }

    const units: ExtractedUnit[] = [];
    for (const sheet of workbook.worksheets) {
      const sheetRows: string[][] = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const values = row.values as ExcelJS.CellValue[];
        // ExcelJS row.values is 1-indexed and may be sparse when leading cells are empty
        const cells = Array.from(values.slice(1), (v) => cellValueToString(v));
        sheetRows.push(cells);
      });
      units.push(...buildSheetUnits(sheet.name, sheetRows, warnings));
    }

    if (units.length === 0) {
      throw new ExtractionError(
        "EMPTY_EXTRACTED_CONTENT",
        "XLSX workbook contains no non-empty worksheets."
      );
    }

    return {
      detectedFormat: "xlsx",
      category: "spreadsheet",
      units,
      warnings,
      ocrUsed: false,
      metadata: { sheetCount: workbook.worksheets.length, unitCount: units.length },
    };
  }
}
