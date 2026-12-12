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
import type { HybridRetrievalService } from "../retrieval/retrieval.service.js";
import type { RagRepository } from "./rag.repo.js";
import { buildGroundedRagPrompt, parseStructuredRagLlmOutput } from "./rag-prompt.js";

function normalizeSnippetForCompare(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function buildVerifiedExcerpt(chunkContent: string, candidateQuote?: string): string {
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
  return cleanChunk.length <= 280 ? cleanChunk : `${cleanChunk.slice(0, 277).trimEnd()}...`;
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

  async askQuestion(userId: string, req: RagAskRequest): Promise<RagAskResponse> {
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

    const retrieval = await this.retrievalService.retrieveEvidence({
      userId,
      question: req.question,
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
        question: retrieval.response.query,
        answer,
        evidenceStatus: "insufficient",
        insufficientEvidence: true,
        model: null,
        promptInjectionDetected: false,
        retrievalMetadata: {
          stage: "pre_llm_gate",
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
      question: retrieval.response.query,
      evidence: retrieval.response.evidence,
      history,
    });

    const completion = await this.llmProvider.complete({
      messages: prompt.messages,
      temperature: 0.1,
      maxTokens: 1200,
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

    // Verify citations strictly against the retrieved candidate handles
    const handleToNumber = new Map<string, number>();
    const seenChunkIds = new Set<string>();
    const verifiedCitations: CitationReference[] = [];

    for (const rawCite of parsed.citations) {
      const handle = rawCite.evidenceId.trim().toUpperCase();
      const matchedChunk: RetrievedEvidenceChunk | undefined = prompt.evidenceHandleMap.get(handle);
      if (!matchedChunk) {
        // Drop hallucinated or out-of-scope evidence handle
        continue;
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
        excerpt: buildVerifiedExcerpt(matchedChunk.content, rawCite.quote),
        score: matchedChunk.combinedScore,
      });
    }

    // Rewrite [E1] or [E1, E2] handles into verified [1] citations and strip unverified handles / empty []
    let finalAnswer = parsed.answer
      .replace(/\[((?:\s*E\d+\s*,?\s*)+)\]/gi, (_full, inner: string) => {
        const handles = inner.match(/E\d+/gi) ?? [];
        return handles
          .map((h) => {
            const num = handleToNumber.get(h.toUpperCase());
            return num ? `[${num}]` : "";
          })
          .join("");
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
      question: retrieval.response.query,
      answer: finalAnswer.trim(),
      evidenceStatus: finalStatus,
      insufficientEvidence,
      model: completion.model,
      promptInjectionDetected: prompt.promptInjectionSignalsDetected,
      retrievalMetadata: {
        stage: "grounded_llm",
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
