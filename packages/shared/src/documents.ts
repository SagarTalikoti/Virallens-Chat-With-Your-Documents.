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

export const EMBEDDING_STATUSES = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "skipped",
] as const;

export const EmbeddingStatusSchema = z.enum(EMBEDDING_STATUSES);
export type EmbeddingStatus = z.infer<typeof EmbeddingStatusSchema>;

export const CHUNK_EMBEDDING_STATUSES = ["pending", "completed", "failed"] as const;
export const ChunkEmbeddingStatusSchema = z.enum(CHUNK_EMBEDDING_STATUSES);
export type ChunkEmbeddingStatus = z.infer<typeof ChunkEmbeddingStatusSchema>;

export const DocumentVersionSummarySchema = z.object({
  id: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  originalFilename: z.string().nullable().optional(),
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
  embeddingStatus: EmbeddingStatusSchema.optional().default("pending"),
  embeddingProvider: z.string().nullable().optional(),
  embeddingModel: z.string().nullable().optional(),
  embeddingDimensions: z.number().int().positive().nullable().optional(),
  chunkCount: z.number().int().nonnegative().optional().default(0),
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
  activeVersion: DocumentVersionSummarySchema.nullable().optional(),
  versionCount: z.number().int().min(1).optional().default(1),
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
  embeddingStatus: EmbeddingStatusSchema.optional().default("pending"),
  chunkCount: z.number().int().nonnegative().optional().default(0),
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

export const DocumentChunkSummarySchema = z.object({
  id: z.string().uuid(),
  chunkIndex: z.number().int().nonnegative(),
  pageNumber: z.number().int().min(1),
  sectionTitle: z.string().nullable(),
  content: z.string(),
  contentHash: z.string(),
  tokenCount: z.number().int().nonnegative(),
  embeddingStatus: ChunkEmbeddingStatusSchema,
  embeddingProvider: z.string().nullable(),
  embeddingModel: z.string().nullable(),
  embeddingDimensions: z.number().int().positive().nullable(),
  sourceLocation: SourceLocationSchema,
  sourceLabel: z.string(),
  metadata: z.record(z.unknown()),
  createdAt: z.string(),
});

export const DocumentChunksResponseSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  embeddingStatus: EmbeddingStatusSchema,
  chunks: z.array(DocumentChunkSummarySchema),
  total: z.number().int().nonnegative(),
});

export const ReplaceDocumentResponseSchema = z.object({
  document: DocumentListItemSchema,
  version: DocumentVersionSummarySchema,
  job: z.object({
    id: z.string().uuid(),
    status: z.enum(["pending", "processing", "completed", "failed"]),
  }),
});

export const DocumentVersionsResponseSchema = z.object({
  documentId: z.string().uuid(),
  title: z.string(),
  activeVersionId: z.string().uuid().nullable(),
  versions: z.array(DocumentVersionSummarySchema),
  total: z.number().int().nonnegative(),
});

export const DELETION_JOB_STATUSES = ["pending", "processing", "completed", "failed"] as const;
export const DeletionJobStatusSchema = z.enum(DELETION_JOB_STATUSES);

export const DeletionJobSummarySchema = z.object({
  id: z.string().uuid(),
  documentId: z.string().uuid().nullable(),
  documentTitle: z.string().nullable(),
  scope: z.enum(["document", "account"]),
  status: DeletionJobStatusSchema,
  retryCount: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  remainingStorageObjects: z.number().int().nonnegative(),
  errorMessage: z.string().nullable(),
  storageCleanedAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const DeleteDocumentResponseSchema = z.object({
  documentId: z.string().uuid(),
  status: DeletionJobStatusSchema,
  alreadyQueued: z.boolean().default(false),
  message: z.string(),
  deletionJob: DeletionJobSummarySchema,
});

export const DeletionJobListResponseSchema = z.object({
  jobs: z.array(DeletionJobSummarySchema),
  total: z.number().int().nonnegative(),
});

export type DocumentChunkSummary = z.infer<typeof DocumentChunkSummarySchema>;
export type DocumentChunksResponse = z.infer<typeof DocumentChunksResponseSchema>;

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
export type ReplaceDocumentResponse = z.infer<typeof ReplaceDocumentResponseSchema>;
export type DocumentVersionsResponse = z.infer<typeof DocumentVersionsResponseSchema>;
export type DeletionJobStatus = z.infer<typeof DeletionJobStatusSchema>;
export type DeletionJobSummary = z.infer<typeof DeletionJobSummarySchema>;
export type DeleteDocumentResponse = z.infer<typeof DeleteDocumentResponseSchema>;
export type DeletionJobListResponse = z.infer<typeof DeletionJobListResponseSchema>;
