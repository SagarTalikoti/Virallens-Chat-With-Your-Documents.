import {
  INSUFFICIENT_EVIDENCE_MESSAGE,
  type CitationReference,
  type ConversationDetailResponse,
  type ConversationListResponse,
  type RagAskRequest,
  type RagAskResponse,
  type RetrievalQueryRequest,
  type RetrieveEvidenceResponse,
  type RetrievedEvidenceChunk,
} from "@virallens/shared";
import type pino from "pino";
import type { LlmProvider } from "../../lib/ai/types.js";
import { NotFoundError, ServiceUnavailableError } from "../../lib/errors.js";
import {
  buildHeuristicFollowupQuery,
  classifyQueryIntent,
  extractQueryAnchors,
  needsConversationContext,
  normalizeUserQuery,
} from "../retrieval/query-processor.js";
import type { HybridRetrievalService } from "../retrieval/retrieval.service.js";
import type { RagRepository } from "./rag.repo.js";
import {
  buildFollowupRewritePrompt,
  buildGroundedRagPrompt,
  parseStructuredRagLlmOutput,
} from "./rag-prompt.js";

function normalizeSnippetForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractMeaningfulWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(
    (w) => !["the", "and", "for", "with", "that", "this", "from", "are", "was"].includes(w)
  );
}

function tokenOverlapRatio(sourceText: string, candidateText: string): number {
  const sourceSet = new Set(extractMeaningfulWords(sourceText));
  const candWords = [...new Set(extractMeaningfulWords(candidateText))];
  if (sourceSet.size === 0 || candWords.length === 0) return 0;
  let shared = 0;
  for (const w of candWords) {
    if (sourceSet.has(w)) shared += 1;
  }
  return shared / candWords.length;
}

/**
 * Verifies whether a cited quote or supporting claim genuinely originates from the chunk content.
 * Prevents hallucinated quotes or misaligned tangential citations from passing verification.
 */
function isCitationGroundedInChunk(
  chunkContent: string,
  candidateQuote?: string,
  supportsClaim?: string,
  inlineReferenced = false
): boolean {
  const normChunk = normalizeSnippetForCompare(chunkContent);

  if (candidateQuote && candidateQuote.trim().length >= 8) {
    const normQuote = normalizeSnippetForCompare(candidateQuote);
    if (normQuote.length >= 8 && normChunk.includes(normQuote)) {
      return true;
    }
    const quoteOverlap = tokenOverlapRatio(chunkContent, candidateQuote);
    if (quoteOverlap >= 0.7) {
      return true;
    }
    // If quote was fabricated and neither supportsClaim nor inline context aligns strongly, reject
    if (supportsClaim && tokenOverlapRatio(chunkContent, supportsClaim) >= 0.55) {
      return true;
    }
    return false;
  }

  if (supportsClaim && supportsClaim.trim().length >= 8) {
    return tokenOverlapRatio(chunkContent, supportsClaim) >= 0.45;
  }

  return inlineReferenced;
}

/**
 * Extracts the best matching verbatim sentence/window from `chunkContent` for highlight precision.
 */
function buildVerifiedExcerpt(
  chunkContent: string,
  candidateQuote?: string,
  supportsClaim?: string,
  question?: string
): string {
  const cleanChunk = chunkContent.trim();
  if (candidateQuote) {
    const cleanQuote = candidateQuote.trim();
    if (
      cleanQuote.length >= 12 &&
      normalizeSnippetForCompare(cleanChunk).includes(normalizeSnippetForCompare(cleanQuote))
    ) {
      return cleanQuote.slice(0, 320);
    }
  }

  const probeText = [supportsClaim, question].filter(Boolean).join(" ").trim();
  if (probeText) {
    const sentences = cleanChunk
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 16);
    if (sentences.length > 1) {
      let bestSentence = sentences[0]!;
      let bestScore = -1;
      for (const s of sentences) {
        const overlap = tokenOverlapRatio(s, probeText);
        if (overlap > bestScore) {
          bestScore = overlap;
          bestSentence = s;
        }
      }
      if (bestScore > 0) {
        return bestSentence.length <= 300
          ? bestSentence
          : `${bestSentence.slice(0, 297).trimEnd()}...`;
      }
    }
  }

  return cleanChunk.length <= 280 ? cleanChunk : `${cleanChunk.slice(0, 277).trimEnd()}...`;
}

function collectReferencedEvidenceHandles(answerText: string): Set<string> {
  const refs = new Set<string>();
  const matches = answerText.match(/\[((?:\s*E\d+\s*,?\s*)+)\]/gi) ?? [];
  for (const block of matches) {
    const handles = block.match(/E\d+/gi) ?? [];
    for (const h of handles) {
      refs.add(h.toUpperCase());
    }
  }
  return refs;
}

export class RagService {
  constructor(
    private readonly repo: RagRepository,
    private readonly retrievalService: HybridRetrievalService,
    private readonly llmProvider: LlmProvider,
    private readonly logger: pino.Logger
  ) {}

  async retrieveEvidence(
    userId: string,
    req: RetrievalQueryRequest
  ): Promise<RetrieveEvidenceResponse> {
    const out = await this.retrievalService.retrieveEvidence({
      userId,
      question: req.question,
      documentIds: req.documentIds,
      topK: req.topK,
    });
    return out.response;
  }

  private async resolveFollowupSearchQuery(
    normalizedQuestion: string,
    history: ReadonlyArray<{ role: "user" | "assistant"; content: string }>
  ): Promise<string> {
    const heuristicFallback = buildHeuristicFollowupQuery(normalizedQuestion, history);
    try {
      const rewrite = await this.llmProvider.complete({
        messages: buildFollowupRewritePrompt(normalizedQuestion, history),
        temperature: 0,
        maxTokens: 100,
        responseFormat: "text",
      });
      const candidate = normalizeUserQuery(rewrite.content)
        .replace(/^["'`]+|["'`]+$/g, "")
        .trim();
      // Reject JSON/structured/empty outputs so mock or malformed rewrites fall back cleanly
      if (
        candidate.length >= 4 &&
        candidate.length <= 260 &&
        !candidate.startsWith("{") &&
        !candidate.startsWith("[")
      ) {
        return candidate;
      }
    } catch {
      // Non-fatal: deterministic follow-up topic expansion handles retrieval reliably
    }
    return heuristicFallback;
  }

  async askQuestion(userId: string, req: RagAskRequest): Promise<RagAskResponse> {
    const normalizedQuestion = normalizeUserQuery(req.question);
    let scopedDocIds = req.documentIds;
    let history: Array<{ role: "user" | "assistant"; content: string }> = [];

    if (req.conversationId) {
      const [conv, recent] = await Promise.all([
        this.repo.findConversationForUser(userId, req.conversationId),
        this.repo.loadRecentMessages(userId, req.conversationId, 6),
      ]);
      if (!conv) {
        throw new NotFoundError("Conversation not found.", "CONVERSATION_NOT_FOUND");
      }
      if (!scopedDocIds || scopedDocIds.length === 0) {
        scopedDocIds = conv.selectedDocumentIds;
      }
      history = recent;
    }

    const retrievalQuery =
      history.length > 0 && needsConversationContext(normalizedQuestion)
        ? await this.resolveFollowupSearchQuery(normalizedQuestion, history)
        : normalizedQuestion;

    const queryIntent = classifyQueryIntent(normalizedQuestion);

    const retrieval = await this.retrievalService.retrieveEvidence({
      userId,
      question: retrievalQuery,
      documentIds: scopedDocIds,
      topK: req.topK,
    });

    const selectedDocIdsForSave =
      scopedDocIds && scopedDocIds.length > 0
        ? scopedDocIds
        : [...new Set(retrieval.response.evidence.map((e) => e.documentId))];

    // Fail-closed insufficient evidence gate BEFORE invoking the LLM
    if (!retrieval.selection.sufficient || retrieval.response.evidence.length === 0) {
      const limitations =
        retrieval.response.limitations.length > 0
          ? retrieval.response.limitations
          : ["No sufficiently relevant passages were found in the active documents."];
      const answer = `${INSUFFICIENT_EVIDENCE_MESSAGE}\n\n${limitations.map((l) => `- ${l}`).join("\n")}`;

      const persisted = await this.repo.persistTurn({
        userId,
        conversationId: req.conversationId,
        selectedDocumentIds: selectedDocIdsForSave,
        question: normalizedQuestion,
        answer,
        evidenceStatus: "insufficient",
        insufficientEvidence: true,
        model: null,
        promptInjectionDetected: false,
        retrievalMetadata: {
          stage: "pre_llm_gate",
          retrievalQuery,
          intent: queryIntent,
          matchedAnchors: retrieval.selection.matchedAnchors,
          missingAnchors: retrieval.selection.missingAnchors,
          candidateCount: retrieval.response.evidence.length,
        },
        citations: [],
      });

      this.logger.info(
        {
          userId,
          conversationId: persisted.conversationId,
          evidenceStatus: "insufficient",
          shortCircuited: true,
        },
        "RAG answered with insufficient evidence prior to LLM call"
      );

      return {
        conversationId: persisted.conversationId,
        messageId: persisted.messageId,
        answer,
        evidenceStatus: "insufficient",
        insufficientEvidence: true,
        citations: [],
        evidence: retrieval.response.evidence,
        limitations,
        model: null,
        promptInjectionSignalsDetected: false,
      };
    }

    const prompt = buildGroundedRagPrompt({
      question: normalizedQuestion,
      evidence: retrieval.response.evidence,
      history,
      intent: queryIntent,
      adjacentContextByChunkId: retrieval.adjacentContextByChunkId,
    });

    const completion = await this.llmProvider.complete({
      messages: prompt.messages,
      temperature: 0.15,
      maxTokens: 2400,
      responseFormat: "json",
    });

    const parsed = parseStructuredRagLlmOutput(completion.content);
    if (!parsed) {
      this.logger.warn(
        { userId, model: completion.model },
        "LLM returned malformed JSON output during grounded RAG generation"
      );
      throw new ServiceUnavailableError(
        "Unable to verify structured citations from the language model response.",
        "LLM_INVALID_OUTPUT"
      );
    }

    // Claim-level citation verification strictly against retrieved candidate handles & primary chunks
    const referencedInAnswer = collectReferencedEvidenceHandles(parsed.answer);
    const hasInlineCitations = referencedInAnswer.size > 0;
    const handleToNumber = new Map<string, number>();
    const seenChunkIds = new Set<string>();
    const verifiedCitations: CitationReference[] = [];
    const questionAnchors = extractQueryAnchors(retrievalQuery);

    for (const rawCite of parsed.citations) {
      const handle = rawCite.evidenceId.trim().toUpperCase();
      const matchedChunk: RetrievedEvidenceChunk | undefined = prompt.evidenceHandleMap.get(handle);
      if (!matchedChunk) {
        // Drop hallucinated or out-of-scope evidence handle
        continue;
      }

      const inlineReferenced = referencedInAnswer.has(handle);
      if (hasInlineCitations && !inlineReferenced) {
        // Prune unreferenced citations unless they directly align with the generated answer
        const answerSupport = tokenOverlapRatio(
          matchedChunk.content,
          rawCite.supportsClaim ?? parsed.answer
        );
        if (answerSupport < 0.35) {
          continue;
        }
      }

      const grounded = isCitationGroundedInChunk(
        matchedChunk.content,
        rawCite.quote,
        rawCite.supportsClaim,
        inlineReferenced || !hasInlineCitations
      );
      if (!grounded) {
        continue;
      }

      // If no specific quote/claim was given, ensure at least minimal semantic/lexical relevance to question
      if (!rawCite.quote && !rawCite.supportsClaim && questionAnchors.meaningfulTerms.length > 0) {
        const hasAnyQuestionRelevance =
          (matchedChunk.vectorSimilarity ?? matchedChunk.combinedScore) >= 0.2 ||
          tokenOverlapRatio(matchedChunk.content, retrievalQuery) > 0;
        if (!hasAnyQuestionRelevance) {
          continue;
        }
      }

      if (seenChunkIds.has(matchedChunk.chunkId)) {
        const existingCite = verifiedCitations.find((c) => c.chunkId === matchedChunk.chunkId);
        if (existingCite) {
          handleToNumber.set(handle, existingCite.citationNumber);
        }
        continue;
      }

      seenChunkIds.add(matchedChunk.chunkId);
      const citationNumber = verifiedCitations.length + 1;
      handleToNumber.set(handle, citationNumber);

      verifiedCitations.push({
        citationNumber,
        chunkId: matchedChunk.chunkId,
        documentId: matchedChunk.documentId,
        documentTitle: matchedChunk.documentTitle,
        ...(matchedChunk.originalFilename
          ? { originalFilename: matchedChunk.originalFilename }
          : {}),
        versionId: matchedChunk.versionId,
        versionNumber: matchedChunk.versionNumber,
        pageNumber: matchedChunk.pageNumber,
        sourceLocation: matchedChunk.sourceLocation,
        sourceLabel: matchedChunk.sourceLabel,
        excerpt: buildVerifiedExcerpt(
          matchedChunk.content,
          rawCite.quote,
          rawCite.supportsClaim,
          retrievalQuery
        ),
        score: matchedChunk.combinedScore,
      });
    }

    // Rewrite [E1] or [E1, E2] handles into verified [1] citations and strip unverified handles / empty []
    let finalAnswer = parsed.answer
      .replace(/\[((?:\s*E\d+\s*,?\s*)+)\]/gi, (_full, inner: string) => {
        const handles = inner.match(/E\d+/gi) ?? [];
        const resolvedNums = [
          ...new Set(
            handles
              .map((h) => handleToNumber.get(h.toUpperCase()))
              .filter((num): num is number => typeof num === "number")
          ),
        ];
        return resolvedNums.map((n) => `[${n}]`).join("");
      })
      .replace(/\[\s*\]/g, "");

    let finalStatus = parsed.evidenceStatus;
    let insufficientEvidence = finalStatus === "insufficient";
    const combinedLimitations = [...retrieval.response.limitations, ...parsed.limitations];

    // Guard against uncited factual claims pretending to be verified
    if (!insufficientEvidence && verifiedCitations.length === 0) {
      finalStatus = "insufficient";
      insufficientEvidence = true;
      combinedLimitations.push(
        "The generated response did not reference any verifiable source chunks from the active documents."
      );
      finalAnswer = `${INSUFFICIENT_EVIDENCE_MESSAGE}\n\n${combinedLimitations.map((l) => `- ${l}`).join("\n")}`;
    } else if (
      insufficientEvidence &&
      !finalAnswer.toLowerCase().includes("couldn't find enough information")
    ) {
      finalAnswer = `${INSUFFICIENT_EVIDENCE_MESSAGE}\n\n${finalAnswer}`;
    }

    const persisted = await this.repo.persistTurn({
      userId,
      conversationId: req.conversationId,
      selectedDocumentIds: selectedDocIdsForSave,
      question: normalizedQuestion,
      answer: finalAnswer.trim(),
      evidenceStatus: finalStatus,
      insufficientEvidence,
      model: completion.model,
      promptInjectionDetected: prompt.promptInjectionSignalsDetected,
      retrievalMetadata: {
        stage: "grounded_llm",
        retrievalQuery,
        intent: queryIntent,
        matchedAnchors: retrieval.selection.matchedAnchors,
        candidateCount: retrieval.response.evidence.length,
        verifiedCitationCount: verifiedCitations.length,
      },
      citations: verifiedCitations,
    });

    this.logger.info(
      {
        userId,
        conversationId: persisted.conversationId,
        evidenceStatus: finalStatus,
        citationCount: verifiedCitations.length,
        promptInjectionSignalsDetected: prompt.promptInjectionSignalsDetected,
        intent: queryIntent,
        model: completion.model,
      },
      "Grounded RAG answer generated and persisted"
    );

    return {
      conversationId: persisted.conversationId,
      messageId: persisted.messageId,
      answer: finalAnswer.trim(),
      evidenceStatus: finalStatus,
      insufficientEvidence,
      citations: persisted.citations,
      evidence: retrieval.response.evidence,
      limitations: [...new Set(combinedLimitations)],
      model: completion.model,
      promptInjectionSignalsDetected: prompt.promptInjectionSignalsDetected,
    };
  }

  async listConversations(userId: string): Promise<ConversationListResponse> {
    const conversations = await this.repo.listConversationsForUser(userId);
    return { conversations, total: conversations.length };
  }

  async getConversationDetail(
    userId: string,
    conversationId: string
  ): Promise<ConversationDetailResponse> {
    const detail = await this.repo.getConversationDetailForUser(userId, conversationId);
    if (!detail) {
      throw new NotFoundError("Conversation not found.", "CONVERSATION_NOT_FOUND");
    }
    return detail;
  }
}
