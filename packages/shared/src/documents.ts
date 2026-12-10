import { z } from "zod";
import { FormatCategorySchema, SourceLocationSchema } from "./formats.js";
import { ProcessingStageSchema } from "./processing.js";

export const EXTRACTION_STATUSES = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "unsupported",
] as const;

export const ExtractionStatusSchema = z.enum(EXTRACTION_STATUSES);
export type ExtractionStatus = z.infer<typeof ExtractionStatusSchema>;

export const DocumentVersionSummarySchema = z.object({
  id: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  fileExtension: z.string(),
  detectedFormat: z.string(),
  formatCategory: FormatCategorySchema,
  mimeType: z.string(),
  detectedMimeType: z.string(),
  fileSizeBytes: z.number().int().positive(),
  sha256: z.string().length(64),
  pageCount: z.number().int().min(1).nullable(),
  processingStage: ProcessingStageSchema,
  extractionStatus: ExtractionStatusSchema,
  isActive: z.boolean(),
  errorMessage: z.string().nullable(),
  extractionWarnings: z.array(z.string()),
  extractionMetadata: z.record(z.unknown()),
  createdAt: z.string(),
  readyAt: z.string().nullable(),
  processingStartedAt: z.string().nullable().optional(),
  processingCompletedAt: z.string().nullable().optional(),
});

export const DocumentListItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  originalFilename: z.string(),
  activeVersionId: z.string().uuid().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  latestVersion: DocumentVersionSummarySchema,
});

export const DocumentListResponseSchema = z.object({
  documents: z.array(DocumentListItemSchema),
  total: z.number().int().nonnegative(),
});

export const DocumentDetailResponseSchema = z.object({
  document: DocumentListItemSchema,
  versions: z.array(DocumentVersionSummarySchema),
});

export const DocumentStatusResponseSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  processingStage: ProcessingStageSchema,
  extractionStatus: ExtractionStatusSchema,
  detectedFormat: z.string(),
  formatCategory: FormatCategorySchema,
  isActive: z.boolean(),
  errorMessage: z.string().nullable(),
  extractionWarnings: z.array(z.string()),
  updatedAt: z.string(),
});

export const UploadDocumentResponseSchema = z.object({
  document: DocumentListItemSchema,
  job: z.object({
    id: z.string().uuid(),
    status: z.enum(["pending", "processing", "completed", "failed"]),
  }),
});

export const DocumentListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  category: FormatCategorySchema.optional(),
  stage: ProcessingStageSchema.optional(),
});

export const ExtractedTableSchema = z.object({
  caption: z.string().optional(),
  headers: z.array(z.string()),
  rows: z.array(z.array(z.string())),
});

export const DocumentExtractedUnitSchema = z.object({
  id: z.string().uuid(),
  unitIndex: z.number().int().nonnegative(),
  contentType: z.enum(["text", "table", "code", "email", "ocr_text"]),
  content: z.string(),
  sourceLocation: SourceLocationSchema,
  sourceLabel: z.string(),
  sectionTitle: z.string().nullable(),
  tables: z.array(ExtractedTableSchema),
  createdAt: z.string(),
});

export const DocumentUnitsResponseSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  extractionStatus: ExtractionStatusSchema,
  units: z.array(DocumentExtractedUnitSchema),
  total: z.number().int().nonnegative(),
});

export const RetryExtractionResponseSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  jobId: z.string().uuid(),
  status: z.literal("pending"),
});

export type DocumentVersionSummary = z.infer<typeof DocumentVersionSummarySchema>;
export type DocumentListItem = z.infer<typeof DocumentListItemSchema>;
export type DocumentListResponse = z.infer<typeof DocumentListResponseSchema>;
export type DocumentDetailResponse = z.infer<typeof DocumentDetailResponseSchema>;
export type DocumentStatusResponse = z.infer<typeof DocumentStatusResponseSchema>;
export type UploadDocumentResponse = z.infer<typeof UploadDocumentResponseSchema>;
export type DocumentListQuery = z.infer<typeof DocumentListQuerySchema>;
export type ExtractedTableDto = z.infer<typeof ExtractedTableSchema>;
export type DocumentExtractedUnit = z.infer<typeof DocumentExtractedUnitSchema>;
export type DocumentUnitsResponse = z.infer<typeof DocumentUnitsResponseSchema>;
export type RetryExtractionResponse = z.infer<typeof RetryExtractionResponseSchema>;
