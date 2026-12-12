import type { RetrieveEvidenceResponse } from "@virallens/shared";
import type pino from "pino";
import type { EmbeddingProvider } from "../../lib/ai/types.js";
import { NotFoundError } from "../../lib/errors.js";
import { EmbeddingProviderError, formatVectorForPg } from "../embeddings/embedding-utils.js";
import { mergeAndDeduplicateCandidates, selectEvidence } from "./evidence-selector.js";
import { buildOrTsQueryString, extractQueryAnchors } from "./query-processor.js";
import type { RetrievalRepository } from "./retrieval.repo.js";
import type {
  EvidenceSelectionResult,
  HybridRetrievalConfig,
  RerankerProvider,
} from "./retrieval.types.js";

export interface RetrievalExecutionOutput {
  response: RetrieveEvidenceResponse;
  selection: EvidenceSelectionResult;
  adjacentContextByChunkId?: Map<string, string>;
  readyDocumentCount: number;
  nonReadyDocuments: Array<{
    id: string;
    title: string;
    processingStage: string;
    extractionStatus: string;
    embeddingStatus: string;
  }>;
  authorizedDocumentIds: string[] | null;
}

export class HybridRetrievalService {
  constructor(
    private readonly repo: RetrievalRepository,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly reranker: RerankerProvider | null,
    private readonly logger: pino.Logger,
    private readonly config: HybridRetrievalConfig
  ) {}

  async retrieveEvidence(input: {
    userId: string;
    question: string;
    documentIds?: readonly string[];
    topK?: number;
  }): Promise<RetrievalExecutionOutput> {
    const anchors = extractQueryAnchors(input.question);
    const effectiveTopK = Math.min(20, Math.max(1, input.topK ?? this.config.finalTopK));

    // Overlap query embedding with DB ownership verification while preserving exact error precedence
    const embedPromise = this.embeddingProvider
      .embedTexts([anchors.normalizedQuery])
      .then((vectors) => ({ ok: true as const, vectors }))
      .catch((err: unknown) => ({ ok: false as const, err }));

    const ownership = await this.repo.verifyOwnedDocuments(input.userId, input.documentIds);
    if (!ownership.allRequestedExist) {
      void embedPromise;
      throw new NotFoundError(
        "One or more selected documents were not found.",
        "DOCUMENT_NOT_FOUND"
      );
    }

    if (ownership.readyDocumentCount === 0) {
      void embedPromise;
      const limitations: string[] = [];
      if (ownership.nonReadyDocuments.length > 0) {
        limitations.push(
          "Selected document versions have not finished indexing yet or failed processing."
        );
      } else {
        limitations.push("No ready documents are available to search for this account.");
      }

      return {
        response: {
          query: anchors.normalizedQuery,
          evidenceStatus: "insufficient",
          insufficientEvidence: true,
          limitations,
          evidence: [],
        },
        selection: {
          sufficient: false,
          selected: [],
          reasons: limitations,
          matchedAnchors: [],
          missingAnchors: anchors.rareAnchors,
        },
        readyDocumentCount: ownership.readyDocumentCount,
        nonReadyDocuments: ownership.nonReadyDocuments,
        authorizedDocumentIds: ownership.authorizedDocumentIds,
      };
    }

    let queryVectorLiteral: string | null = null;
    const embedResult = await embedPromise;
    if (embedResult.ok) {
      const firstVector = embedResult.vectors[0];
      if (firstVector) {
        queryVectorLiteral = formatVectorForPg(firstVector, this.embeddingProvider.dimensions);
      }
    } else {
      const err = embedResult.err;
      // Fail loudly if embedding API is unconfigured; fallback to lexical branch on transient outages
      if (err instanceof EmbeddingProviderError && err.notConfigured) {
        throw err;
      }
      this.logger.warn(
        {
          userId: input.userId,
          code: err instanceof EmbeddingProviderError ? err.code : "EMBEDDING_QUERY_FAILED",
        },
        "Query embedding failed; falling back to PostgreSQL full-text search branch"
      );
    }

    const fallbackOrTsQuery = buildOrTsQueryString(anchors.meaningfulTerms);

    const rawCandidates = await this.repo.searchHybridChunks({
      userId: input.userId,
      queryVectorLiteral,
      queryText: anchors.normalizedQuery,
      fallbackOrTsQuery,
      documentIds: ownership.authorizedDocumentIds,
      vectorLimit: this.config.vectorCandidates,
      lexicalLimit: this.config.lexicalCandidates,
      rrfK: this.config.rrfK,
    });

    const rerankScores =
      this.reranker && rawCandidates.length > 0
        ? await this.reranker.rerank(anchors.normalizedQuery, rawCandidates)
        : [];

    const deduped = mergeAndDeduplicateCandidates(rawCandidates, rerankScores);
    const selection = selectEvidence({
      query: anchors.normalizedQuery,
      candidates: deduped,
      topK: effectiveTopK,
      maxChunksPerDoc: this.config.maxChunksPerDoc,
      minVectorSimilarity: this.config.minVectorSimilarity,
    });

    const limitations = [...selection.reasons];
    if (ownership.nonReadyDocuments.length > 0 && ownership.authorizedDocumentIds) {
      limitations.push(
        `${ownership.nonReadyDocuments.length} selected document(s) are not yet ready and were excluded from search.`
      );
    }

    const adjacentContextByChunkId =
      selection.sufficient &&
      selection.selected.length > 0 &&
      typeof this.repo.loadAdjacentContextForChunks === "function"
        ? await this.repo.loadAdjacentContextForChunks(input.userId, selection.selected)
        : new Map<string, string>();

    this.logger.info(
      {
        userId: input.userId,
        rawCandidateCount: rawCandidates.length,
        dedupedCount: deduped.length,
        selectedCount: selection.selected.length,
        sufficient: selection.sufficient,
        usedVectorBranch: Boolean(queryVectorLiteral),
        intent: anchors.intent,
      },
      "Hybrid retrieval completed"
    );

    return {
      response: {
        query: anchors.normalizedQuery,
        evidenceStatus: selection.sufficient ? "sufficient" : "insufficient",
        insufficientEvidence: !selection.sufficient,
        limitations,
        evidence: selection.selected,
      },
      selection,
      adjacentContextByChunkId,
      readyDocumentCount: ownership.readyDocumentCount,
      nonReadyDocuments: ownership.nonReadyDocuments,
      authorizedDocumentIds: ownership.authorizedDocumentIds,
    };
  }
}
