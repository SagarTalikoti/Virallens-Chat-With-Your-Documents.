import { z } from "zod";
import { SourceLocationSchema } from "./formats.js";

export const EVIDENCE_STATUSES = ["sufficient", "partial", "insufficient", "conflicting"] as const;

export const EvidenceStatusSchema = z.enum(EVIDENCE_STATUSES);
export type EvidenceStatus = z.infer<typeof EvidenceStatusSchema>;

export const RetrievalQueryRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Question must be at least 2 characters.")
    .max(2000, "Question must not exceed 2000 characters."),
  documentIds: z.array(z.string().uuid("Each documentId must be a valid UUID.")).max(50).optional(),
  topK: z.number().int().min(1).max(20).optional(),
});

export const RagAskRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Question must be at least 2 characters.")
    .max(2000, "Question must not exceed 2000 characters."),
  documentIds: z.array(z.string().uuid("Each documentId must be a valid UUID.")).max(50).optional(),
  conversationId: z.string().uuid("Invalid conversationId.").optional(),
  topK: z.number().int().min(1).max(20).optional(),
});

export const RetrievedEvidenceChunkSchema = z.object({
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentTitle: z.string(),
  originalFilename: z.string().optional(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  chunkIndex: z.number().int().nonnegative(),
  pageNumber: z.number().int().min(1),
  sectionTitle: z.string().nullable(),
  content: z.string(),
  sourceLocation: SourceLocationSchema,
  sourceLabel: z.string(),
  vectorSimilarity: z.number().nullable(),
  lexicalScore: z.number().nullable(),
  vectorRank: z.number().int().positive().nullable(),
  lexicalRank: z.number().int().positive().nullable(),
  rrfScore: z.number().nonnegative(),
  rerankScore: z.number().nullable(),
  combinedScore: z.number().nonnegative(),
});

export const CitationReferenceSchema = z.object({
  citationId: z.string().uuid().optional(),
  citationNumber: z.number().int().min(1),
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentTitle: z.string(),
  originalFilename: z.string().optional(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().min(1),
  pageNumber: z.number().int().min(1),
  sourceLocation: SourceLocationSchema,
  sourceLabel: z.string(),
  excerpt: z.string().min(1),
  score: z.number().nullable(),
});

export const RetrieveEvidenceResponseSchema = z.object({
  query: z.string(),
  evidenceStatus: EvidenceStatusSchema,
  insufficientEvidence: z.boolean(),
  limitations: z.array(z.string()),
  evidence: z.array(RetrievedEvidenceChunkSchema),
});

export const RagAskResponseSchema = z.object({
  conversationId: z.string().uuid(),
  messageId: z.string().uuid(),
  answer: z.string(),
  evidenceStatus: EvidenceStatusSchema,
  insufficientEvidence: z.boolean(),
  citations: z.array(CitationReferenceSchema),
  evidence: z.array(RetrievedEvidenceChunkSchema),
  limitations: z.array(z.string()),
  model: z.string().nullable(),
  promptInjectionSignalsDetected: z.boolean(),
});

export const ConversationSummarySchema = z.object({
  id: z.string().uuid(),
  documentId: z.string().uuid().nullable(),
  selectedDocumentIds: z.array(z.string().uuid()),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ConversationMessageDtoSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  evidenceStatus: EvidenceStatusSchema,
  insufficientEvidence: z.boolean(),
  model: z.string().nullable(),
  promptInjectionSignalsDetected: z.boolean(),
  citations: z.array(CitationReferenceSchema),
  createdAt: z.string(),
});

export const ConversationListResponseSchema = z.object({
  conversations: z.array(ConversationSummarySchema),
  total: z.number().int().nonnegative(),
});

export const ConversationDetailResponseSchema = z.object({
  conversation: ConversationSummarySchema,
  messages: z.array(ConversationMessageDtoSchema),
});

export type RetrievalQueryRequest = z.infer<typeof RetrievalQueryRequestSchema>;
export type RagAskRequest = z.infer<typeof RagAskRequestSchema>;
export type RetrievedEvidenceChunk = z.infer<typeof RetrievedEvidenceChunkSchema>;
export type CitationReference = z.infer<typeof CitationReferenceSchema>;
export type RetrieveEvidenceResponse = z.infer<typeof RetrieveEvidenceResponseSchema>;
export type RagAskResponse = z.infer<typeof RagAskResponseSchema>;
export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;
export type ConversationMessageDto = z.infer<typeof ConversationMessageDtoSchema>;
export type ConversationListResponse = z.infer<typeof ConversationListResponseSchema>;
export type ConversationDetailResponse = z.infer<typeof ConversationDetailResponseSchema>;
