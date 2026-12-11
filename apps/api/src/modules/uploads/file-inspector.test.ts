import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inspectUploadedFile, type FileInspectionLimits } from "./file-inspector.js";

const DEFAULT_LIMITS: FileInspectionLimits = {
  maxUploadBytes: 25 * 1024 * 1024,
  maxArchiveUncompressedBytes: 10 * 1024 * 1024,
  maxArchiveEntries: 500,
  maxCompressionRatio: 100,
};

function makeOle2Buffer(markerUtf16: string): Buffer {
  const header = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const padding = Buffer.alloc(64, 0);
  const marker = Buffer.from(markerUtf16, "utf16le");
  return Buffer.concat([header, padding, marker, padding]);
}

async function makeOoxmlZip(
  kind: "docx" | "xlsx" | "pptx",
  extraFile?: { path: string; data: Buffer | string }
): Promise<Buffer> {
  const zip = new JSZip();
  if (kind === "docx") {
    zip.file(
      "[Content_Types].xml",
      `<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    );
    zip.file(
      "word/document.xml",
      `<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>`
    );
  } else if (kind === "xlsx") {
    zip.file(
      "[Content_Types].xml",
      `<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`
    );
    zip.file(
      "xl/workbook.xml",
      `<workbook><sheets><sheet name="Sheet1" sheetId="1"/></sheets></workbook>`
    );
  } else {
    zip.file(
      "[Content_Types].xml",
      `<Types><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>`
    );
    zip.file("ppt/presentation.xml", `<p:presentation/>`);
  }
  if (extraFile) {
    zip.file(extraFile.path, extraFile.data);
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function makeOdfZip(mimetype: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", mimetype, { compression: "STORE" });
  zip.file("content.xml", `<office:document-content/>`);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

describe("multi-format file inspector & security validation", () => {
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "virallens-inspector-"));
  });

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function writeFixture(name: string, content: Buffer | string): Promise<string> {
    const filePath = path.join(
      tmpDir,
      `${Date.now()}-${Math.random().toString(16).slice(2)}-${name}`
    );
    await fs.writeFile(filePath, content);
    return filePath;
  }

  it("validates representative files from all 7 supported format categories", async () => {
    const fixtures: Array<{
      filename: string;
      mime: string;
      data: Buffer | string;
      expectedFormat: string;
      expectedCategory: string;
    }> = [
      // 1. Documents
      {
        filename: "report.pdf",
        mime: "application/pdf",
        data: Buffer.from(
          "%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 1 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
        ),
        expectedFormat: "pdf",
        expectedCategory: "document",
      },
      {
        filename: "memo.docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        data: await makeOoxmlZip("docx"),
        expectedFormat: "docx",
        expectedCategory: "document",
      },
      {
        filename: "legacy.doc",
        mime: "application/msword",
        data: makeOle2Buffer("WordDocument"),
        expectedFormat: "doc",
        expectedCategory: "document",
      },
      {
        filename: "notes.txt",
        mime: "text/plain",
        data: "Plain text document content.\nLine 2.\n",
        expectedFormat: "txt",
        expectedCategory: "document",
      },
      {
        filename: "brief.rtf",
        mime: "application/rtf",
        data: "{\\rtf1\\ansi Hello ViralLens}",
        expectedFormat: "rtf",
        expectedCategory: "document",
      },
      {
        filename: "writer.odt",
        mime: "application/vnd.oasis.opendocument.text",
        data: await makeOdfZip("application/vnd.oasis.opendocument.text"),
        expectedFormat: "odt",
        expectedCategory: "document",
      },
      // 2. Spreadsheets
      {
        filename: "budget.xlsx",
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        data: await makeOoxmlZip("xlsx"),
        expectedFormat: "xlsx",
        expectedCategory: "spreadsheet",
      },
      {
        filename: "legacy.xls",
        mime: "application/vnd.ms-excel",
        data: makeOle2Buffer("Workbook"),
        expectedFormat: "xls",
        expectedCategory: "spreadsheet",
      },
      {
        filename: "metrics.csv",
        mime: "text/csv",
        data: "quarter,revenue\nQ1,120000\nQ2,145000\n",
        expectedFormat: "csv",
        expectedCategory: "spreadsheet",
      },
      {
        filename: "sheet.ods",
        mime: "application/vnd.oasis.opendocument.spreadsheet",
        data: await makeOdfZip("application/vnd.oasis.opendocument.spreadsheet"),
        expectedFormat: "ods",
        expectedCategory: "spreadsheet",
      },
      // 3. Presentations
      {
        filename: "deck.pptx",
        mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        data: await makeOoxmlZip("pptx"),
        expectedFormat: "pptx",
        expectedCategory: "presentation",
      },
      {
        filename: "legacy.ppt",
        mime: "application/vnd.ms-powerpoint",
        data: makeOle2Buffer("PowerPoint Document"),
        expectedFormat: "ppt",
        expectedCategory: "presentation",
      },
      {
        filename: "slides.odp",
        mime: "application/vnd.oasis.opendocument.presentation",
        data: await makeOdfZip("application/vnd.oasis.opendocument.presentation"),
        expectedFormat: "odp",
        expectedCategory: "presentation",
      },
      // 4. Web & structured data
      {
        filename: "page.html",
        mime: "text/html",
        data: "<!doctype html><html><body><h1>Title</h1><p>Body</p></body></html>",
        expectedFormat: "html",
        expectedCategory: "web_data",
      },
      {
        filename: "legacy.htm",
        mime: "text/html",
        data: "<html><body><p>HTM file</p></body></html>",
        expectedFormat: "html",
        expectedCategory: "web_data",
      },
      {
        filename: "feed.xml",
        mime: "application/xml",
        data: '<?xml version="1.0"?><root><item>ok</item></root>',
        expectedFormat: "xml",
        expectedCategory: "web_data",
      },
      {
        filename: "config.json",
        mime: "application/json",
        data: JSON.stringify({ service: "virallens", version: 1 }),
        expectedFormat: "json",
        expectedCategory: "web_data",
      },
      {
        filename: "readme.md",
        mime: "text/markdown",
        data: "# Heading\n\nParagraph text.\n",
        expectedFormat: "markdown",
        expectedCategory: "web_data",
      },
      // 5. Email
      {
        filename: "thread.eml",
        mime: "message/rfc822",
        data: "From: a@example.com\r\nTo: b@example.com\r\nSubject: Q1 Update\r\n\r\nHello team.",
        expectedFormat: "eml",
        expectedCategory: "email",
      },
      {
        filename: "outlook.msg",
        mime: "application/vnd.ms-outlook",
        data: makeOle2Buffer("__substg1.0_0037001F"),
        expectedFormat: "msg",
        expectedCategory: "email",
      },
      // 6. Images
      {
        filename: "scan.png",
        mime: "image/png",
        data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
        expectedFormat: "png",
        expectedCategory: "image",
      },
      {
        filename: "photo.jpg",
        mime: "image/jpeg",
        data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
        expectedFormat: "jpeg",
        expectedCategory: "image",
      },
      {
        filename: "photo.jpeg",
        mime: "image/jpeg",
        data: Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]),
        expectedFormat: "jpeg",
        expectedCategory: "image",
      },
      {
        filename: "doc.tiff",
        mime: "image/tiff",
        data: Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00]),
        expectedFormat: "tiff",
        expectedCategory: "image",
      },
      {
        filename: "diagram.webp",
        mime: "image/webp",
        data: Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 "),
        expectedFormat: "webp",
        expectedCategory: "image",
      },
      // 7. Source code
      {
        filename: "app.js",
        mime: "text/javascript",
        data: "export const x = 1;\n",
        expectedFormat: "js",
        expectedCategory: "code",
      },
      {
        filename: "app.ts",
        mime: "text/typescript",
        data: "export const x: number = 1;\n",
        expectedFormat: "ts",
        expectedCategory: "code",
      },
      {
        filename: "view.jsx",
        mime: "text/jsx",
        data: "export function V() { return <div />; }\n",
        expectedFormat: "jsx",
        expectedCategory: "code",
      },
      {
        filename: "view.tsx",
        mime: "text/tsx",
        data: "export function V(): null { return null; }\n",
        expectedFormat: "tsx",
        expectedCategory: "code",
      },
      {
        filename: "script.py",
        mime: "text/x-python",
        data: "def add(a, b):\n    return a + b\n",
        expectedFormat: "py",
        expectedCategory: "code",
      },
      {
        filename: "main.go",
        mime: "text/x-go",
        data: "package main\nfunc main() {}\n",
        expectedFormat: "go",
        expectedCategory: "code",
      },
      {
        filename: "Main.java",
        mime: "text/x-java-source",
        data: "class Main { public static void main(String[] a) {} }\n",
        expectedFormat: "java",
        expectedCategory: "code",
      },
      {
        filename: "lib.c",
        mime: "text/x-c",
        data: "int main(void) { return 0; }\n",
        expectedFormat: "c",
        expectedCategory: "code",
      },
      {
        filename: "lib.cpp",
        mime: "text/x-c++src",
        data: "int main() { return 0; }\n",
        expectedFormat: "cpp",
        expectedCategory: "code",
      },
      {
        filename: "schema.sql",
        mime: "application/sql",
        data: "SELECT id FROM users;\n",
        expectedFormat: "sql",
        expectedCategory: "code",
      },
      {
        filename: "styles.css",
        mime: "text/css",
        data: "body { color: #172033; }\n",
        expectedFormat: "css",
        expectedCategory: "code",
      },
    ];

    for (const fixture of fixtures) {
      const filePath = await writeFixture(fixture.filename, fixture.data);
      const res = await inspectUploadedFile({
        filePath,
        originalFilename: fixture.filename,
        declaredMimeType: fixture.mime,
        limits: DEFAULT_LIMITS,
      });
      expect(res.detectedFormat).toBe(fixture.expectedFormat);
      expect(res.formatCategory).toBe(fixture.expectedCategory);
      expect(res.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it("rejects executables, scripts, and SVG XSS files", async () => {
    const pePath = await writeFixture("payload.exe", Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
    await expect(
      inspectUploadedFile({
        filePath: pePath,
        originalFilename: "payload.exe",
        declaredMimeType: "application/octet-stream",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/blocked for security/);

    const shPath = await writeFixture("run.sh", "#!/bin/sh\nrm -rf /\n");
    await expect(
      inspectUploadedFile({
        filePath: shPath,
        originalFilename: "run.sh",
        declaredMimeType: "text/x-shellscript",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/blocked for security/);

    const svgPath = await writeFixture(
      "icon.svg",
      `<svg onload="alert(1)"><script>alert(1)</script></svg>`
    );
    await expect(
      inspectUploadedFile({
        filePath: svgPath,
        originalFilename: "icon.svg",
        declaredMimeType: "image/svg+xml",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/blocked for security/);

    // Disguised PE executable with .pdf extension
    const fakePdfPath = await writeFixture(
      "fake.pdf",
      Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00])
    );
    await expect(
      inspectUploadedFile({
        filePath: fakePdfPath,
        originalFilename: "fake.pdf",
        declaredMimeType: "application/pdf",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/Executable or script binary/);

    // Disguised ELF binary with .ts extension
    const fakeTsPath = await writeFixture("evil.ts", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02]));
    await expect(
      inspectUploadedFile({
        filePath: fakeTsPath,
        originalFilename: "evil.ts",
        declaredMimeType: "text/typescript",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/Executable or script binary/);
  });

  it("rejects misleading extensions across mismatched formats", async () => {
    // PNG bytes claiming to be .jpg
    const pngAsJpg = await writeFixture(
      "misleading.jpg",
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    );
    await expect(
      inspectUploadedFile({
        filePath: pngAsJpg,
        originalFilename: "misleading.jpg",
        declaredMimeType: "image/jpeg",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/does not match extension/);

    // XLSX container renamed to .docx
    const xlsxAsDocx = await writeFixture("sheet.docx", await makeOoxmlZip("xlsx"));
    await expect(
      inspectUploadedFile({
        filePath: xlsxAsDocx,
        originalFilename: "sheet.docx",
        declaredMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/does not match extension/);

    // Generic ZIP renamed to .docx
    const zip = new JSZip();
    zip.file("random.txt", "not an office doc");
    const genericZip = await writeFixture(
      "archive.docx",
      await zip.generateAsync({ type: "nodebuffer" })
    );
    await expect(
      inspectUploadedFile({
        filePath: genericZip,
        originalFilename: "archive.docx",
        declaredMimeType: "application/zip",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/Generic ZIP archives/);
  });

  it("rejects archive bombs, ZIP slip traversal, VBA macros, XXE, and corrupted files", async () => {
    // High compression ratio ZIP bomb (>100:1)
    const bombZip = new JSZip();
    bombZip.file(
      "[Content_Types].xml",
      `<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    );
    bombZip.file("word/document.xml", Buffer.alloc(2 * 1024 * 1024, 0x41));
    const bombPath = await writeFixture(
      "bomb.docx",
      await bombZip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
        compressionOptions: { level: 9 },
      })
    );
    await expect(
      inspectUploadedFile({
        filePath: bombPath,
        originalFilename: "bomb.docx",
        declaredMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/compression ratio|decompression bomb/);

    // Macro-enabled OOXML disguised as .docx
    const macroPath = await writeFixture(
      "macro.docx",
      await makeOoxmlZip("docx", { path: "word/vbaProject.bin", data: Buffer.from("macro") })
    );
    await expect(
      inspectUploadedFile({
        filePath: macroPath,
        originalFilename: "macro.docx",
        declaredMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/Macro-enabled/);

    // XXE in XML
    const xxePath = await writeFixture(
      "xxe.xml",
      `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><foo>&xxe;</foo>`
    );
    await expect(
      inspectUploadedFile({
        filePath: xxePath,
        originalFilename: "xxe.xml",
        declaredMimeType: "application/xml",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/ENTITY declarations/);

    // Truncated PDF missing %%EOF
    const truncatedPdf = await writeFixture(
      "broken.pdf",
      Buffer.from(
        "%PDF-1.7\n1 0 obj\n<< /Length 1000 >>\nstream\nabcdefghijklmnopqrstuvwxyz0123456789"
      )
    );
    await expect(
      inspectUploadedFile({
        filePath: truncatedPdf,
        originalFilename: "broken.pdf",
        declaredMimeType: "application/pdf",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/truncated or corrupted/);

    // Invalid JSON
    const badJson = await writeFixture("bad.json", "{invalid-json");
    await expect(
      inspectUploadedFile({
        filePath: badJson,
        originalFilename: "bad.json",
        declaredMimeType: "application/json",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/valid JSON/);

    // Binary NUL bytes in .txt
    const nulTxt = await writeFixture("nul.txt", Buffer.from([0x41, 0x00, 0x42, 0x43]));
    await expect(
      inspectUploadedFile({
        filePath: nulTxt,
        originalFilename: "nul.txt",
        declaredMimeType: "text/plain",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toThrow(/Binary NUL bytes/);

    // Encrypted OOXML (password-protected Office doc wrapped in OLE2 EncryptedPackage)
    const encryptedDocx = await writeFixture(
      "secret.docx",
      makeOle2Buffer("EncryptionInfo EncryptedPackage")
    );
    await expect(
      inspectUploadedFile({
        filePath: encryptedDocx,
        originalFilename: "secret.docx",
        declaredMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toMatchObject({ code: "PASSWORD_PROTECTED_FILE" });

    // Padded standalone SVG (> 512 bytes before <svg>) disguised as .txt must be blocked
    const paddedSvgPath = await writeFixture(
      "fake.txt",
      `<!-- ${"a".repeat(700)} --><svg onload="alert(1)"><text>xss</text></svg>`
    );
    await expect(
      inspectUploadedFile({
        filePath: paddedSvgPath,
        originalFilename: "fake.txt",
        declaredMimeType: "text/plain",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN_FILE_TYPE" });

    // Legitimate .tsx React component containing inline <svg> icon must be allowed
    const validTsxPath = await writeFixture(
      "Icon.tsx",
      `export function Icon() { return (<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4" /></svg>); }`
    );
    const tsxRes = await inspectUploadedFile({
      filePath: validTsxPath,
      originalFilename: "Icon.tsx",
      declaredMimeType: "text/tsx",
      limits: DEFAULT_LIMITS,
    });
    expect(tsxRes.detectedFormat).toBe("tsx");

    // Empty 0-byte upload rejected
    const emptyFile = await writeFixture("empty.pdf", Buffer.alloc(0));
    await expect(
      inspectUploadedFile({
        filePath: emptyFile,
        originalFilename: "empty.pdf",
        declaredMimeType: "application/pdf",
        limits: DEFAULT_LIMITS,
      })
    ).rejects.toMatchObject({ code: "EMPTY_FILE" });
  });
});
