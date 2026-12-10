import { z } from "zod";
import { ExtractionStatusSchema, DocumentExtractedUnitSchema } from "./documents.js";
import { FormatCategorySchema, SourceLocationSchema } from "./formats.js";
import { ProcessingStageSchema } from "./processing.js";

export const VerifiedCitationDetailSchema = z.object({
  citationId: z.string().uuid(),
  messageId: z.string().uuid(),
  conversationId: z.string().uuid(),
  citationNumber: z.number().int().min(1),
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentTitle: z.string(),
  originalFilename: z.string(),
  detectedFormat: z.string(),
  formatCategory: FormatCategorySchema,
  versionId: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  isActiveVersion: z.boolean(),
  isDeletedDocument: z.boolean(),
  versionStatusNote: z.string().nullable(),
  pageNumber: z.number().int().min(1),
  sourceLocation: SourceLocationSchema,
  sourceLabel: z.string(),
  excerpt: z.string(),
  chunkContent: z.string(),
  score: z.number().nullable(),
  verified: z.literal(true),
});

export const MessageCitationsResponseSchema = z.object({
  messageId: z.string().uuid(),
  conversationId: z.string().uuid(),
  citations: z.array(VerifiedCitationDetailSchema),
});

export const VerifyCitationRequestSchema = z.object({
  chunkId: z.string().uuid("Invalid chunkId."),
  documentId: z.string().uuid("Invalid documentId.").optional(),
  versionId: z.string().uuid("Invalid versionId.").optional(),
  requireActiveVersion: z.boolean().default(true),
});

export const VerifyCitationResponseSchema = z.object({
  valid: z.boolean(),
  chunkId: z.string().uuid(),
  documentId: z.string().uuid().nullable(),
  documentTitle: z.string().nullable(),
  versionId: z.string().uuid().nullable(),
  versionNumber: z.number().int().nullable(),
  isActiveVersion: z.boolean(),
  pageNumber: z.number().int().nullable(),
  sourceLocation: SourceLocationSchema.nullable(),
  sourceLabel: z.string().nullable(),
  excerpt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
});

export const DocumentPreviewResponseSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  isActiveVersion: z.boolean(),
  activeVersionNumber: z.number().int().nullable(),
  title: z.string(),
  originalFilename: z.string(),
  detectedFormat: z.string(),
  formatCategory: FormatCategorySchema,
  detectedMimeType: z.string(),
  pageCount: z.number().int().nullable(),
  processingStage: ProcessingStageSchema,
  extractionStatus: ExtractionStatusSchema,
  extractionWarnings: z.array(z.string()),
  hasBinaryStream: z.boolean(),
  units: z.array(DocumentExtractedUnitSchema),
  totalUnits: z.number().int().nonnegative(),
});

export type VerifiedCitationDetail = z.infer<typeof VerifiedCitationDetailSchema>;
export type MessageCitationsResponse = z.infer<typeof MessageCitationsResponseSchema>;
export type VerifyCitationRequest = z.infer<typeof VerifyCitationRequestSchema>;
export type VerifyCitationResponse = z.infer<typeof VerifyCitationResponseSchema>;
export type DocumentPreviewResponse = z.infer<typeof DocumentPreviewResponseSchema>;
