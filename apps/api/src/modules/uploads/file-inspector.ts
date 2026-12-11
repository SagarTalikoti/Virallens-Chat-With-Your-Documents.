import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import {
  DANGEROUS_EXTENSIONS,
  FORMAT_BY_EXTENSION,
  FORMAT_BY_ID,
  type FormatCategory,
  type SupportedFormatSpec,
} from "@virallens/shared";
import { BadRequestError } from "../../lib/errors.js";

export interface FileInspectionLimits {
  maxUploadBytes: number;
  maxArchiveUncompressedBytes: number;
  maxArchiveEntries: number;
  maxCompressionRatio: number;
}

export interface InspectedFileResult {
  fileExtension: string;
  detectedFormat: string;
  formatCategory: FormatCategory;
  detectedMimeType: string;
  declaredMimeType: string;
  fileSizeBytes: number;
  sha256: string;
  warnings: string[];
  inspectionMetadata: Record<string, unknown>;
}

const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function extractSanitizedExtension(filename: string): string {
  const ext = path.extname(filename).toLowerCase().replace(/^\./, "");
  return ext;
}

function detectBinarySignature(header: Buffer): string | null {
  if (header.length >= 2 && header[0] === 0x4d && header[1] === 0x5a) {
    return "executable_pe";
  }
  if (
    header.length >= 4 &&
    header[0] === 0x7f &&
    header[1] === 0x45 &&
    header[2] === 0x4c &&
    header[3] === 0x46
  ) {
    return "executable_elf";
  }
  if (
    header.length >= 4 &&
    ((header[0] === 0xfe && header[1] === 0xed && header[2] === 0xfa && header[3] === 0xce) ||
      (header[0] === 0xfe && header[1] === 0xed && header[2] === 0xfa && header[3] === 0xcf) ||
      (header[0] === 0xcf && header[1] === 0xfa && header[2] === 0xed && header[3] === 0xfe) ||
      (header[0] === 0xca && header[1] === 0xfe && header[2] === 0xba && header[3] === 0xbe))
  ) {
    return "executable_macho";
  }
  if (header.length >= 2 && header[0] === 0x23 && header[1] === 0x21) {
    return "executable_shebang";
  }
  if (header.subarray(0, 1024).includes(Buffer.from("%PDF-"))) {
    return "pdf";
  }
  if (header.length >= 8 && header.subarray(0, 8).equals(PNG_MAGIC)) {
    return "png";
  }
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return "jpeg";
  }
  if (
    header.length >= 4 &&
    ((header[0] === 0x49 && header[1] === 0x49 && header[2] === 0x2a && header[3] === 0x00) ||
      (header[0] === 0x4d && header[1] === 0x4d && header[2] === 0x00 && header[3] === 0x2a))
  ) {
    return "tiff";
  }
  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString("ascii") === "RIFF" &&
    header.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  if (header.length >= 8 && header.subarray(0, 8).equals(OLE2_MAGIC)) {
    return "ole2";
  }
  if (header.length >= 4 && header.subarray(0, 4).equals(ZIP_MAGIC)) {
    return "zip_container";
  }
  if (header.subarray(0, 64).toString("utf8").trimStart().startsWith("{\\rtf")) {
    return "rtf";
  }
  return null;
}

async function computeSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function readHeadSample(filePath: string, maxBytes: number): Promise<Buffer> {
  const handle = await fsp.open(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function readTailSample(
  filePath: string,
  fileSize: number,
  maxBytes: number
): Promise<Buffer> {
  const start = Math.max(0, fileSize - maxBytes);
  const length = fileSize - start;
  const handle = await fsp.open(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function readZipEntryLimited(
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry,
  maxBytes: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, readStream) => {
      if (err || !readStream) {
        reject(err ?? new Error("Failed to open archive entry stream"));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      readStream.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          readStream.destroy();
          reject(
            new BadRequestError(
              "Archive metadata entry exceeds safe inspection limit.",
              "ARCHIVE_BOMB_REJECTED"
            )
          );
          return;
        }
        chunks.push(chunk);
      });
      readStream.on("error", reject);
      readStream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
  });
}

async function inspectZipContainer(
  filePath: string,
  limits: FileInspectionLimits
): Promise<{ detectedFormat: string; entryCount: number; totalUncompressedBytes: number }> {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(new BadRequestError("Corrupted or unreadable office archive.", "CORRUPTED_ARCHIVE"));
        return;
      }

      let entryCount = 0;
      let totalUncompressed = 0;
      let odfMimetype: string | null = null;
      let contentTypesXml: string | null = null;
      let hasWordDir = false;
      let hasXlDir = false;
      let hasPptDir = false;
      let hasVbaMacro = false;
      let rejected = false;

      const fail = (err: Error) => {
        if (rejected) return;
        rejected = true;
        zipfile.close();
        reject(err);
      };

      zipfile.readEntry();
      zipfile.on("error", () => {
        fail(new BadRequestError("Corrupted archive structure.", "CORRUPTED_ARCHIVE"));
      });

      zipfile.on("entry", (entry: yauzl.Entry) => {
        if (rejected) return;
        entryCount += 1;

        if (entryCount > limits.maxArchiveEntries) {
          fail(
            new BadRequestError(
              "Archive exceeds maximum allowed entry count.",
              "ARCHIVE_BOMB_REJECTED"
            )
          );
          return;
        }

        const name = entry.fileName;
        if (name.startsWith("/") || name.includes("..") || name.includes("\\")) {
          fail(
            new BadRequestError(
              "Archive contains unsafe path traversal entries.",
              "UNSAFE_ARCHIVE_PATH"
            )
          );
          return;
        }

        totalUncompressed += entry.uncompressedSize;
        if (totalUncompressed > limits.maxArchiveUncompressedBytes) {
          fail(
            new BadRequestError(
              "Archive exceeds safe uncompressed size limit (decompression bomb protection).",
              "ARCHIVE_BOMB_REJECTED"
            )
          );
          return;
        }

        if (
          entry.uncompressedSize > 10_240 &&
          (entry.compressedSize === 0 ||
            entry.uncompressedSize / entry.compressedSize > limits.maxCompressionRatio)
        ) {
          fail(
            new BadRequestError(
              "Archive compression ratio exceeds safe threshold.",
              "ARCHIVE_BOMB_REJECTED"
            )
          );
          return;
        }

        const lowerName = name.toLowerCase();
        if (lowerName.endsWith("vbaproject.bin") || lowerName.includes("/macros/")) {
          hasVbaMacro = true;
        }
        if (lowerName.startsWith("word/")) hasWordDir = true;
        if (lowerName.startsWith("xl/")) hasXlDir = true;
        if (lowerName.startsWith("ppt/")) hasPptDir = true;

        if (lowerName === "mimetype" && entry.uncompressedSize <= 512) {
          readZipEntryLimited(zipfile, entry, 512)
            .then((val) => {
              odfMimetype = val.trim();
              zipfile.readEntry();
            })
            .catch(fail);
          return;
        }

        if (lowerName === "[content_types].xml") {
          readZipEntryLimited(zipfile, entry, 512 * 1024)
            .then((val) => {
              contentTypesXml = val;
              zipfile.readEntry();
            })
            .catch(fail);
          return;
        }

        zipfile.readEntry();
      });

      zipfile.on("end", () => {
        if (rejected) return;
        if (hasVbaMacro) {
          reject(
            new BadRequestError(
              "Macro-enabled office files are rejected for security.",
              "MACRO_FILES_FORBIDDEN"
            )
          );
          return;
        }

        if (odfMimetype === "application/vnd.oasis.opendocument.text") {
          resolve({ detectedFormat: "odt", entryCount, totalUncompressedBytes: totalUncompressed });
          return;
        }
        if (odfMimetype === "application/vnd.oasis.opendocument.spreadsheet") {
          resolve({ detectedFormat: "ods", entryCount, totalUncompressedBytes: totalUncompressed });
          return;
        }
        if (odfMimetype === "application/vnd.oasis.opendocument.presentation") {
          resolve({ detectedFormat: "odp", entryCount, totalUncompressedBytes: totalUncompressed });
          return;
        }

        const ctLower = (contentTypesXml ?? "").toLowerCase();
        if (ctLower.includes("macroenabled")) {
          reject(
            new BadRequestError(
              "Macro-enabled OOXML documents are rejected for security.",
              "MACRO_FILES_FORBIDDEN"
            )
          );
          return;
        }

        if (hasWordDir && ctLower.includes("wordprocessingml.document")) {
          resolve({
            detectedFormat: "docx",
            entryCount,
            totalUncompressedBytes: totalUncompressed,
          });
          return;
        }
        if (hasXlDir && ctLower.includes("spreadsheetml.sheet")) {
          resolve({
            detectedFormat: "xlsx",
            entryCount,
            totalUncompressedBytes: totalUncompressed,
          });
          return;
        }
        if (hasPptDir && ctLower.includes("presentationml.presentation")) {
          resolve({
            detectedFormat: "pptx",
            entryCount,
            totalUncompressedBytes: totalUncompressed,
          });
          return;
        }

        reject(
          new BadRequestError(
            "Generic ZIP archives and unrecognized container files are not allowed.",
            "UNSUPPORTED_ARCHIVE_FORMAT"
          )
        );
      });
    });
  });
}

async function inspectOle2Binary(filePath: string): Promise<string> {
  // Inspect up to first 4 MiB (or full smaller file) for OLE2 UTF-16LE directory stream markers.
  const stat = await fsp.stat(filePath);
  const sampleSize = Math.min(stat.size, 4 * 1024 * 1024);
  const buf = await readHeadSample(filePath, sampleSize);
  const utf16Text = buf.toString("utf16le");

  if (utf16Text.includes("EncryptedPackage") || utf16Text.includes("EncryptionInfo")) {
    throw new BadRequestError(
      "Password-protected or encrypted Office documents are not supported.",
      "PASSWORD_PROTECTED_FILE"
    );
  }
  if (utf16Text.includes("WordDocument")) {
    return "doc";
  }
  if (utf16Text.includes("Workbook") || utf16Text.includes("Book")) {
    return "xls";
  }
  if (utf16Text.includes("PowerPoint Document")) {
    return "ppt";
  }
  if (utf16Text.includes("__substg1.0_") || utf16Text.includes("__properties_version1.0")) {
    return "msg";
  }

  throw new BadRequestError(
    "Unrecognized or corrupted legacy OLE2 binary file.",
    "UNSUPPORTED_OLE2_FILE"
  );
}

function decodeValidUtf8Text(buf: Buffer): string {
  // Reject NUL bytes (indicates binary/UTF-16/executable masquerading as text)
  if (buf.includes(0x00)) {
    throw new BadRequestError(
      "Binary NUL bytes detected in text-based file.",
      "BINARY_CONTENT_IN_TEXT_FILE"
    );
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    const decoded = decoder.decode(buf);
    return decoded.replace(/^\uFEFF/, "");
  } catch {
    throw new BadRequestError(
      "File does not contain valid UTF-8 text encoding.",
      "INVALID_TEXT_ENCODING"
    );
  }
}

function validateTextFormatStructure(
  spec: SupportedFormatSpec,
  fullText: string,
  warnings: string[]
): void {
  const trimmed = fullText.trim();
  if (trimmed.length === 0) {
    throw new BadRequestError("Uploaded text file is empty.", "EMPTY_FILE");
  }

  // Catch HTML/SVG/PE payloads disguised inside non-HTML text files
  if (spec.id === "json") {
    try {
      JSON.parse(trimmed);
    } catch {
      throw new BadRequestError("File does not contain valid JSON.", "INVALID_JSON_FILE");
    }
    return;
  }

  if (spec.id === "xml") {
    if (!trimmed.startsWith("<")) {
      throw new BadRequestError("File does not contain valid XML markup.", "INVALID_XML_FILE");
    }
    if (/<!ENTITY\s+/i.test(trimmed)) {
      throw new BadRequestError(
        "XML files containing DTD ENTITY declarations are rejected for security.",
        "UNSAFE_XML_ENTITY"
      );
    }
    return;
  }

  if (spec.id === "html") {
    if (!/<[a-z!/][\s\S]*>/i.test(trimmed)) {
      throw new BadRequestError("File does not contain valid HTML tags.", "INVALID_HTML_FILE");
    }
    if (/<script[\s>]/i.test(trimmed)) {
      warnings.push("HTML contains <script> tags; stored strictly as inert untrusted text.");
    }
    return;
  }

  if (spec.id === "eml") {
    const headerBlock = fullText.split(/\r?\n\r?\n/, 1)[0] ?? "";
    const matchedHeaders = ["from:", "to:", "subject:", "date:", "mime-version:"].filter((h) =>
      headerBlock.toLowerCase().includes(h)
    );
    if (matchedHeaders.length < 2) {
      throw new BadRequestError(
        "EML file is missing required RFC 5322 email headers.",
        "INVALID_EML_FILE"
      );
    }
    return;
  }

  if (spec.id === "csv") {
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) {
      throw new BadRequestError("CSV file has no rows.", "EMPTY_FILE");
    }
  }
}

export async function inspectUploadedFile(input: {
  filePath: string;
  originalFilename: string;
  declaredMimeType: string;
  limits: FileInspectionLimits;
}): Promise<InspectedFileResult> {
  const warnings: string[] = [];
  const stat = await fsp.stat(input.filePath);

  if (stat.size <= 0) {
    throw new BadRequestError("Uploaded file is empty.", "EMPTY_FILE");
  }
  if (stat.size > input.limits.maxUploadBytes) {
    throw new BadRequestError(
      `File exceeds maximum upload size of ${Math.round(input.limits.maxUploadBytes / (1024 * 1024))} MB.`,
      "FILE_TOO_LARGE"
    );
  }

  const ext = extractSanitizedExtension(input.originalFilename);
  if (!ext) {
    throw new BadRequestError(
      "Uploaded file must include a supported file extension.",
      "MISSING_EXTENSION"
    );
  }

  if (DANGEROUS_EXTENSIONS.has(ext)) {
    throw new BadRequestError(
      `File extension ".${ext}" is blocked for security reasons.`,
      "FORBIDDEN_FILE_TYPE"
    );
  }

  const declaredSpec = FORMAT_BY_EXTENSION.get(ext);
  if (!declaredSpec) {
    throw new BadRequestError(`Unsupported file extension ".${ext}".`, "UNSUPPORTED_FILE_TYPE");
  }

  const head = await readHeadSample(input.filePath, Math.min(stat.size, 8192));
  const binarySig = detectBinarySignature(head);

  if (binarySig && binarySig.startsWith("executable_")) {
    throw new BadRequestError(
      "Executable or script binary signatures are strictly forbidden.",
      "EXECUTABLE_FILE_FORBIDDEN"
    );
  }

  // Standalone SVG XSS protection across full 8 KiB header sample (without blocking JSX/HTML inline markup snippets)
  const headText = head.toString("utf8");
  const isStandaloneSvgDoc =
    /^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!DOCTYPE[\s\S]*?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg\b/i.test(
      headText
    );
  const containsSvgTagInNonCode =
    declaredSpec.category !== "code" &&
    declaredSpec.id !== "html" &&
    declaredSpec.id !== "markdown" &&
    declaredSpec.id !== "xml" &&
    /<svg[\s>]/i.test(headText);
  if ((isStandaloneSvgDoc && declaredSpec.id !== "xml") || containsSvgTagInNonCode) {
    throw new BadRequestError(
      "SVG content is blocked due to active script execution risks.",
      "FORBIDDEN_FILE_TYPE"
    );
  }

  const sha256 = await computeSha256(input.filePath);
  const inspectionMetadata: Record<string, unknown> = {};
  let detectedSpec: SupportedFormatSpec = declaredSpec;

  if (binarySig === "zip_container") {
    const zipInfo = await inspectZipContainer(input.filePath, input.limits);
    if (zipInfo.detectedFormat !== declaredSpec.id) {
      throw new BadRequestError(
        `File content detected as "${zipInfo.detectedFormat}" does not match extension ".${ext}".`,
        "EXTENSION_CONTENT_MISMATCH"
      );
    }
    inspectionMetadata.archiveEntries = zipInfo.entryCount;
    inspectionMetadata.archiveUncompressedBytes = zipInfo.totalUncompressedBytes;
    detectedSpec = FORMAT_BY_ID.get(zipInfo.detectedFormat) ?? declaredSpec;
  } else if (binarySig === "ole2") {
    const oleType = await inspectOle2Binary(input.filePath);
    if (oleType !== declaredSpec.id) {
      throw new BadRequestError(
        `Legacy OLE2 content detected as "${oleType}" does not match extension ".${ext}".`,
        "EXTENSION_CONTENT_MISMATCH"
      );
    }
    detectedSpec = FORMAT_BY_ID.get(oleType) ?? declaredSpec;
  } else if (
    binarySig === "pdf" ||
    binarySig === "png" ||
    binarySig === "jpeg" ||
    binarySig === "tiff" ||
    binarySig === "webp" ||
    binarySig === "rtf"
  ) {
    if (binarySig !== declaredSpec.id) {
      throw new BadRequestError(
        `File signature detected as "${binarySig}" does not match extension ".${ext}".`,
        "EXTENSION_CONTENT_MISMATCH"
      );
    }
    if (binarySig === "pdf") {
      if (stat.size < 64) {
        throw new BadRequestError("PDF file is truncated or corrupted.", "CORRUPTED_PDF");
      }
      const tail = await readTailSample(input.filePath, stat.size, 1024);
      if (!tail.includes(Buffer.from("%%EOF"))) {
        throw new BadRequestError(
          "PDF file appears truncated or corrupted (missing EOF marker).",
          "CORRUPTED_PDF"
        );
      }
    }
    detectedSpec = FORMAT_BY_ID.get(binarySig) ?? declaredSpec;
  } else {
    // No binary magic header matched. Binary formats MUST have matched above!
    const binaryRequiredIds = new Set([
      "pdf",
      "docx",
      "doc",
      "rtf",
      "odt",
      "xlsx",
      "xls",
      "ods",
      "pptx",
      "ppt",
      "odp",
      "msg",
      "png",
      "jpeg",
      "tiff",
      "webp",
    ]);
    if (binaryRequiredIds.has(declaredSpec.id)) {
      throw new BadRequestError(
        `File content does not match the expected binary signature for ".${ext}".`,
        "EXTENSION_CONTENT_MISMATCH"
      );
    }

    // Read full text file (within maxUploadBytes) to verify UTF-8 & structure
    const fullBuffer = await fsp.readFile(input.filePath);
    const text = decodeValidUtf8Text(fullBuffer);
    validateTextFormatStructure(declaredSpec, text, warnings);
    inspectionMetadata.lineCount = text.split(/\r?\n/).length;
  }

  const normalizedDeclaredMime = input.declaredMimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    normalizedDeclaredMime &&
    normalizedDeclaredMime !== "application/octet-stream" &&
    !detectedSpec.acceptedMimeTypes.includes(normalizedDeclaredMime)
  ) {
    warnings.push(
      `Client declared MIME "${normalizedDeclaredMime}" differed from detected "${detectedSpec.canonicalMimeType}".`
    );
  }

  return {
    fileExtension: ext,
    detectedFormat: detectedSpec.id,
    formatCategory: detectedSpec.category,
    detectedMimeType: detectedSpec.canonicalMimeType,
    declaredMimeType: normalizedDeclaredMime || detectedSpec.canonicalMimeType,
    fileSizeBytes: stat.size,
    sha256,
    warnings,
    inspectionMetadata,
  };
}
