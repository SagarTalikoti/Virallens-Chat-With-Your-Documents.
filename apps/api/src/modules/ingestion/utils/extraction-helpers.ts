import type { Readable } from "node:stream";
import yauzl from "yauzl";
import { ExtractionError, type ExtractedTable, type ExtractionLimits } from "../types.js";

export async function streamToBoundedBuffer(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new ExtractionError(
        "FILE_SIZE_LIMIT_EXCEEDED",
        `File exceeds maximum extraction size limit of ${maxBytes} bytes.`
      );
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks);
}

export function normalizeLineText(text: string): string {
  return text
    .split("\u0000")
    .join("")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function formatTableAsMarkdown(table: ExtractedTable): string {
  const cleanCell = (val: string): string =>
    val
      .replace(/\r?\n+/g, " ")
      .replace(/\|/g, "\\|")
      .trim();

  const headers = table.headers.map(cleanCell);
  const colCount = Math.max(headers.length, ...table.rows.map((r) => r.length), 1);

  const normalizedHeaders = Array.from(
    { length: colCount },
    (_, i) => headers[i] || `Column ${i + 1}`
  );
  const separator = Array.from({ length: colCount }, () => "---");

  const lines: string[] = [];
  if (table.caption) {
    lines.push(`Table: ${table.caption}`);
  }
  lines.push(`| ${normalizedHeaders.join(" | ")} |`);
  lines.push(`| ${separator.join(" | ")} |`);

  for (const row of table.rows) {
    const cells = Array.from({ length: colCount }, (_, i) => cleanCell(row[i] ?? ""));
    lines.push(`| ${cells.join(" | ")} |`);
  }

  return lines.join("\n");
}

function readZipEntry(
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry,
  maxBytes: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, readStream) => {
      if (err || !readStream) {
        reject(new ExtractionError("CORRUPTED_ARCHIVE", "Failed to read archive entry stream."));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      readStream.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          readStream.destroy();
          reject(
            new ExtractionError(
              "ARCHIVE_BOMB_REJECTED",
              "Archive entry exceeds safe uncompressed byte limit."
            )
          );
          return;
        }
        chunks.push(chunk);
      });
      readStream.on("error", () => {
        reject(new ExtractionError("CORRUPTED_ARCHIVE", "Corrupted compressed stream in archive."));
      });
      readStream.on("end", () => resolve(Buffer.concat(chunks)));
    });
  });
}

export async function readZipMatchingEntries(
  zipBuffer: Buffer,
  limits: ExtractionLimits,
  predicate: (entryName: string) => boolean
): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(zipBuffer, { lazyEntries: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(new ExtractionError("CORRUPTED_ARCHIVE", "Corrupted or invalid ZIP office file."));
        return;
      }

      const entries = new Map<string, Buffer>();
      let entryCount = 0;
      let totalUncompressed = 0;
      let failed = false;

      const abort = (err: Error) => {
        if (failed) return;
        failed = true;
        zipfile.close();
        reject(err);
      };

      zipfile.readEntry();
      zipfile.on("error", () => {
        abort(new ExtractionError("CORRUPTED_ARCHIVE", "Invalid ZIP archive structure."));
      });

      zipfile.on("entry", (entry: yauzl.Entry) => {
        if (failed) return;
        entryCount += 1;
        if (entryCount > limits.maxArchiveEntries) {
          abort(
            new ExtractionError("ARCHIVE_BOMB_REJECTED", "Archive exceeds maximum entry count.")
          );
          return;
        }

        const name = entry.fileName;
        if (name.startsWith("/") || name.includes("..") || name.includes("\\")) {
          abort(
            new ExtractionError(
              "UNSAFE_ARCHIVE_PATH",
              "Archive contains unsafe path traversal entry."
            )
          );
          return;
        }

        const lower = name.toLowerCase();
        if (lower.endsWith("vbaproject.bin") || lower.includes("/macros/")) {
          abort(
            new ExtractionError(
              "MACRO_FILES_FORBIDDEN",
              "Macro-enabled office files are blocked for security."
            )
          );
          return;
        }

        totalUncompressed += entry.uncompressedSize;
        if (totalUncompressed > limits.maxArchiveUncompressedBytes) {
          abort(
            new ExtractionError(
              "ARCHIVE_BOMB_REJECTED",
              "Archive exceeds maximum uncompressed size limit."
            )
          );
          return;
        }

        if (
          entry.uncompressedSize > 10_240 &&
          (entry.compressedSize === 0 ||
            entry.uncompressedSize / entry.compressedSize > limits.maxCompressionRatio)
        ) {
          abort(
            new ExtractionError(
              "ARCHIVE_BOMB_REJECTED",
              "Archive compression ratio exceeds safe threshold."
            )
          );
          return;
        }

        if (!name.endsWith("/") && predicate(name)) {
          readZipEntry(zipfile, entry, limits.maxArchiveUncompressedBytes)
            .then((buf) => {
              entries.set(name, buf);
              zipfile.readEntry();
            })
            .catch(abort);
          return;
        }

        zipfile.readEntry();
      });

      zipfile.on("end", () => {
        if (!failed) {
          resolve(entries);
        }
      });
    });
  });
}
