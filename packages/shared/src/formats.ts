import { z } from "zod";

export const FORMAT_CATEGORIES = [
  "document",
  "spreadsheet",
  "presentation",
  "web_data",
  "email",
  "image",
  "code",
] as const;

export const FormatCategorySchema = z.enum(FORMAT_CATEGORIES);
export type FormatCategory = z.infer<typeof FormatCategorySchema>;

export const FORMAT_CATEGORY_LABELS: Record<FormatCategory, string> = {
  document: "Documents",
  spreadsheet: "Spreadsheets",
  presentation: "Presentations",
  web_data: "Web & Structured Data",
  email: "Email",
  image: "Images",
  code: "Source Code",
};

export const SOURCE_LOCATION_KINDS = [
  "page",
  "section",
  "sheet_row",
  "slide",
  "ocr_image",
  "code_lines",
  "email_message",
  "structured_text",
] as const;

export const SourceLocationKindSchema = z.enum(SOURCE_LOCATION_KINDS);
export type SourceLocationKind = z.infer<typeof SourceLocationKindSchema>;

export const SourceLocationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("page"),
    pageNumber: z.number().int().min(1),
  }),
  z.object({
    kind: z.literal("section"),
    sectionTitle: z.string().min(1),
    paragraphIndex: z.number().int().min(1).optional(),
  }),
  z.object({
    kind: z.literal("sheet_row"),
    sheetName: z.string().min(1),
    rowStart: z.number().int().min(1),
    rowEnd: z.number().int().min(1),
  }),
  z.object({
    kind: z.literal("slide"),
    slideNumber: z.number().int().min(1),
    slideTitle: z.string().optional(),
  }),
  z.object({
    kind: z.literal("ocr_image"),
    imageLabel: z.string().min(1),
    pageNumber: z.number().int().min(1).optional(),
    ocrConfidence: z.number().min(0).max(1).optional(),
  }),
  z.object({
    kind: z.literal("code_lines"),
    filePath: z.string().min(1),
    lineStart: z.number().int().min(1),
    lineEnd: z.number().int().min(1),
    symbolName: z.string().optional(),
  }),
  z.object({
    kind: z.literal("email_message"),
    subject: z.string().optional(),
    section: z.enum(["headers", "body", "attachment_metadata"]),
  }),
  z.object({
    kind: z.literal("structured_text"),
    pathOrHeading: z.string().min(1),
    lineStart: z.number().int().min(1).optional(),
    lineEnd: z.number().int().min(1).optional(),
  }),
]);

export type SourceLocation = z.infer<typeof SourceLocationSchema>;

export interface SupportedFormatSpec {
  readonly id: string;
  readonly label: string;
  readonly category: FormatCategory;
  readonly extensions: readonly string[];
  readonly canonicalMimeType: string;
  readonly acceptedMimeTypes: readonly string[];
  readonly sourceLocationKind: SourceLocationKind;
  readonly requiresOcrPotentially: boolean;
  readonly extractionPipelineStatus: "pending_ingestion_stage" | "ready";
}

export const SUPPORTED_FORMAT_SPECS: readonly SupportedFormatSpec[] = [
  // 1. Documents
  {
    id: "pdf",
    label: "PDF",
    category: "document",
    extensions: ["pdf"],
    canonicalMimeType: "application/pdf",
    acceptedMimeTypes: ["application/pdf", "application/x-pdf"],
    sourceLocationKind: "page",
    requiresOcrPotentially: true,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "docx",
    label: "DOCX",
    category: "document",
    extensions: ["docx"],
    canonicalMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    acceptedMimeTypes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/octet-stream",
    ],
    sourceLocationKind: "section",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "doc",
    label: "DOC",
    category: "document",
    extensions: ["doc"],
    canonicalMimeType: "application/msword",
    acceptedMimeTypes: [
      "application/msword",
      "application/vnd.ms-word",
      "application/octet-stream",
    ],
    sourceLocationKind: "section",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "txt",
    label: "TXT",
    category: "document",
    extensions: ["txt"],
    canonicalMimeType: "text/plain",
    acceptedMimeTypes: ["text/plain", "application/octet-stream"],
    sourceLocationKind: "structured_text",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "rtf",
    label: "RTF",
    category: "document",
    extensions: ["rtf"],
    canonicalMimeType: "application/rtf",
    acceptedMimeTypes: ["application/rtf", "text/rtf", "application/octet-stream"],
    sourceLocationKind: "section",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "odt",
    label: "ODT",
    category: "document",
    extensions: ["odt"],
    canonicalMimeType: "application/vnd.oasis.opendocument.text",
    acceptedMimeTypes: ["application/vnd.oasis.opendocument.text", "application/octet-stream"],
    sourceLocationKind: "section",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },

  // 2. Spreadsheets
  {
    id: "xlsx",
    label: "XLSX",
    category: "spreadsheet",
    extensions: ["xlsx"],
    canonicalMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    acceptedMimeTypes: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/octet-stream",
    ],
    sourceLocationKind: "sheet_row",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "xls",
    label: "XLS",
    category: "spreadsheet",
    extensions: ["xls"],
    canonicalMimeType: "application/vnd.ms-excel",
    acceptedMimeTypes: ["application/vnd.ms-excel", "application/octet-stream"],
    sourceLocationKind: "sheet_row",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "csv",
    label: "CSV",
    category: "spreadsheet",
    extensions: ["csv"],
    canonicalMimeType: "text/csv",
    acceptedMimeTypes: ["text/csv", "application/csv", "text/plain", "application/vnd.ms-excel"],
    sourceLocationKind: "sheet_row",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "ods",
    label: "ODS",
    category: "spreadsheet",
    extensions: ["ods"],
    canonicalMimeType: "application/vnd.oasis.opendocument.spreadsheet",
    acceptedMimeTypes: [
      "application/vnd.oasis.opendocument.spreadsheet",
      "application/octet-stream",
    ],
    sourceLocationKind: "sheet_row",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },

  // 3. Presentations
  {
    id: "pptx",
    label: "PPTX",
    category: "presentation",
    extensions: ["pptx"],
    canonicalMimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    acceptedMimeTypes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/octet-stream",
    ],
    sourceLocationKind: "slide",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "ppt",
    label: "PPT",
    category: "presentation",
    extensions: ["ppt"],
    canonicalMimeType: "application/vnd.ms-powerpoint",
    acceptedMimeTypes: ["application/vnd.ms-powerpoint", "application/octet-stream"],
    sourceLocationKind: "slide",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "odp",
    label: "ODP",
    category: "presentation",
    extensions: ["odp"],
    canonicalMimeType: "application/vnd.oasis.opendocument.presentation",
    acceptedMimeTypes: [
      "application/vnd.oasis.opendocument.presentation",
      "application/octet-stream",
    ],
    sourceLocationKind: "slide",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },

  // 4. Web and structured data
  {
    id: "html",
    label: "HTML",
    category: "web_data",
    extensions: ["html", "htm"],
    canonicalMimeType: "text/html",
    acceptedMimeTypes: ["text/html", "application/xhtml+xml", "text/plain"],
    sourceLocationKind: "structured_text",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "xml",
    label: "XML",
    category: "web_data",
    extensions: ["xml"],
    canonicalMimeType: "application/xml",
    acceptedMimeTypes: ["application/xml", "text/xml", "text/plain"],
    sourceLocationKind: "structured_text",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "json",
    label: "JSON",
    category: "web_data",
    extensions: ["json"],
    canonicalMimeType: "application/json",
    acceptedMimeTypes: ["application/json", "text/json", "text/plain"],
    sourceLocationKind: "structured_text",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "markdown",
    label: "Markdown",
    category: "web_data",
    extensions: ["md", "markdown"],
    canonicalMimeType: "text/markdown",
    acceptedMimeTypes: ["text/markdown", "text/x-markdown", "text/plain"],
    sourceLocationKind: "section",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },

  // 5. Email
  {
    id: "eml",
    label: "EML",
    category: "email",
    extensions: ["eml"],
    canonicalMimeType: "message/rfc822",
    acceptedMimeTypes: ["message/rfc822", "text/plain", "application/octet-stream"],
    sourceLocationKind: "email_message",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "msg",
    label: "MSG",
    category: "email",
    extensions: ["msg"],
    canonicalMimeType: "application/vnd.ms-outlook",
    acceptedMimeTypes: ["application/vnd.ms-outlook", "application/octet-stream"],
    sourceLocationKind: "email_message",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },

  // 6. Images
  {
    id: "png",
    label: "PNG",
    category: "image",
    extensions: ["png"],
    canonicalMimeType: "image/png",
    acceptedMimeTypes: ["image/png"],
    sourceLocationKind: "ocr_image",
    requiresOcrPotentially: true,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "jpeg",
    label: "JPEG",
    category: "image",
    extensions: ["jpg", "jpeg"],
    canonicalMimeType: "image/jpeg",
    acceptedMimeTypes: ["image/jpeg", "image/pjpeg"],
    sourceLocationKind: "ocr_image",
    requiresOcrPotentially: true,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "tiff",
    label: "TIFF",
    category: "image",
    extensions: ["tiff", "tif"],
    canonicalMimeType: "image/tiff",
    acceptedMimeTypes: ["image/tiff", "image/x-tiff"],
    sourceLocationKind: "ocr_image",
    requiresOcrPotentially: true,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "webp",
    label: "WEBP",
    category: "image",
    extensions: ["webp"],
    canonicalMimeType: "image/webp",
    acceptedMimeTypes: ["image/webp"],
    sourceLocationKind: "ocr_image",
    requiresOcrPotentially: true,
    extractionPipelineStatus: "pending_ingestion_stage",
  },

  // 7. Source code
  {
    id: "js",
    label: "JavaScript",
    category: "code",
    extensions: ["js"],
    canonicalMimeType: "text/javascript",
    acceptedMimeTypes: ["text/javascript", "application/javascript", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "ts",
    label: "TypeScript",
    category: "code",
    extensions: ["ts"],
    canonicalMimeType: "text/typescript",
    acceptedMimeTypes: ["text/typescript", "application/typescript", "text/plain", "video/mp2t"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "jsx",
    label: "JSX",
    category: "code",
    extensions: ["jsx"],
    canonicalMimeType: "text/jsx",
    acceptedMimeTypes: ["text/jsx", "text/javascript", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "tsx",
    label: "TSX",
    category: "code",
    extensions: ["tsx"],
    canonicalMimeType: "text/tsx",
    acceptedMimeTypes: ["text/tsx", "text/typescript", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "py",
    label: "Python",
    category: "code",
    extensions: ["py"],
    canonicalMimeType: "text/x-python",
    acceptedMimeTypes: ["text/x-python", "application/x-python-code", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "go",
    label: "Go",
    category: "code",
    extensions: ["go"],
    canonicalMimeType: "text/x-go",
    acceptedMimeTypes: ["text/x-go", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "java",
    label: "Java",
    category: "code",
    extensions: ["java"],
    canonicalMimeType: "text/x-java-source",
    acceptedMimeTypes: ["text/x-java-source", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "c",
    label: "C",
    category: "code",
    extensions: ["c"],
    canonicalMimeType: "text/x-c",
    acceptedMimeTypes: ["text/x-c", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "cpp",
    label: "C++",
    category: "code",
    extensions: ["cpp", "cc", "cxx", "hpp", "h"],
    canonicalMimeType: "text/x-c++src",
    acceptedMimeTypes: ["text/x-c++src", "text/x-c", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "sql",
    label: "SQL",
    category: "code",
    extensions: ["sql"],
    canonicalMimeType: "application/sql",
    acceptedMimeTypes: ["application/sql", "text/x-sql", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
  {
    id: "css",
    label: "CSS",
    category: "code",
    extensions: ["css"],
    canonicalMimeType: "text/css",
    acceptedMimeTypes: ["text/css", "text/plain"],
    sourceLocationKind: "code_lines",
    requiresOcrPotentially: false,
    extractionPipelineStatus: "pending_ingestion_stage",
  },
] as const;

export const FORMAT_BY_ID: ReadonlyMap<string, SupportedFormatSpec> = new Map(
  SUPPORTED_FORMAT_SPECS.map((spec) => [spec.id, spec])
);

export const FORMAT_BY_EXTENSION: ReadonlyMap<string, SupportedFormatSpec> = new Map(
  SUPPORTED_FORMAT_SPECS.flatMap((spec) => spec.extensions.map((ext) => [ext, spec] as const))
);

export const ALLOWED_EXTENSIONS: readonly string[] = SUPPORTED_FORMAT_SPECS.flatMap(
  (spec) => spec.extensions
);

export const ALLOWED_ACCEPT_ATTRIBUTE: string = ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(
  ","
);

export const DANGEROUS_EXTENSIONS = new Set<string>([
  "exe",
  "dll",
  "bat",
  "cmd",
  "ps1",
  "psm1",
  "sh",
  "bash",
  "zsh",
  "vbs",
  "vbe",
  "msi",
  "msp",
  "com",
  "scr",
  "pif",
  "jar",
  "war",
  "apk",
  "dmg",
  "iso",
  "img",
  "bin",
  "elf",
  "so",
  "dylib",
  "app",
  "docm",
  "xlsm",
  "pptm",
  "svg",
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
]);
