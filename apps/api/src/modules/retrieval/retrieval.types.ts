import type { RetrievedEvidenceChunk, SourceLocation } from "@virallens/shared";

export interface HybridRetrievalConfig {
  vectorCandidates: number;
  lexicalCandidates: number;
  finalTopK: number;
  rrfK: number;
  minVectorSimilarity: number;
  maxChunksPerDoc: number;
}

export const DEFAULT_RETRIEVAL_CONFIG: HybridRetrievalConfig = {
  vectorCandidates: 25,
  lexicalCandidates: 25,
  finalTopK: 8,
  rrfK: 60,
  minVectorSimilarity: 0.28,
  maxChunksPerDoc: 6,
};

export interface RawHybridCandidate {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  originalFilename?: string;
  versionId: string;
  versionNumber: number;
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  contentHash: string;
  sourceLocation: SourceLocation;
  sourceLabel: string;
  vectorSimilarity: number | null;
  lexicalScore: number | null;
  vectorRank: number | null;
  lexicalRank: number | null;
  rrfScore: number;
}

export interface RerankScore {
  chunkId: string;
  score: number;
}

export interface RerankerProvider {
  readonly providerName: string;
  rerank(query: string, candidates: readonly RawHybridCandidate[]): Promise<RerankScore[]>;
}

export interface EvidenceSelectionResult {
  sufficient: boolean;
  selected: RetrievedEvidenceChunk[];
  reasons: string[];
  matchedAnchors: string[];
  missingAnchors: string[];
}
