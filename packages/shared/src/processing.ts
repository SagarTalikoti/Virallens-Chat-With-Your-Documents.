import { z } from "zod";

export const PROCESSING_STAGES = [
  "uploaded",
  "extracting_text",
  "processing_pages",
  "chunking",
  "generating_embeddings",
  "indexing",
  "ready",
  "failed",
] as const;

export const ProcessingStageSchema = z.enum(PROCESSING_STAGES);
export type ProcessingStage = z.infer<typeof ProcessingStageSchema>;

export const PROCESSING_STAGE_LABELS: Record<ProcessingStage, string> = {
  uploaded: "Uploaded",
  extracting_text: "Extracting text",
  processing_pages: "Processing pages",
  chunking: "Chunking",
  generating_embeddings: "Generating embeddings",
  indexing: "Indexing",
  ready: "Ready",
  failed: "Failed",
};

export const INSUFFICIENT_EVIDENCE_MESSAGE =
  "I couldn't find enough information in the selected document to answer that reliably.";
