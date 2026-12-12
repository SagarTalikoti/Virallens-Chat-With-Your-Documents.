import type { RetrievedEvidenceChunk } from "@virallens/shared";
import { extractQueryAnchors, hasWordBoundaryMatch } from "./query-processor.js";
import type {
  EvidenceSelectionResult,
  RawHybridCandidate,
  RerankScore,
} from "./retrieval.types.js";

function normalizeTokensForOverlap(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  return new Set(words);
}

function tokenContainmentRatio(smaller: Set<string>, larger: Set<string>): number {
  if (smaller.size === 0 || larger.size === 0) return 0;
  let shared = 0;
  for (const tok of smaller) {
    if (larger.has(tok)) shared += 1;
  }
  return shared / Math.min(smaller.size, larger.size);
}

export function mergeAndDeduplicateCandidates(
  candidates: readonly RawHybridCandidate[],
  rerankScores: readonly RerankScore[]
): RetrievedEvidenceChunk[] {
  const rerankMap = new Map<string, number>();
  for (const r of rerankScores) {
    rerankMap.set(r.chunkId, r.score);
  }

  const maxRrf = Math.max(...candidates.map((c) => c.rrfScore), 1e-9);

  const scored: RetrievedEvidenceChunk[] = candidates.map((c) => {
    const rerankScore = rerankMap.get(c.chunkId) ?? null;
    const normalizedRrf = c.rrfScore / maxRrf;
    const combinedScore =
      rerankScore !== null
        ? Number((normalizedRrf * 0.5 + rerankScore * 0.5).toFixed(6))
        : Number(normalizedRrf.toFixed(6));

    return {
      chunkId: c.chunkId,
      documentId: c.documentId,
      documentTitle: c.documentTitle,
      ...(c.originalFilename ? { originalFilename: c.originalFilename } : {}),
      versionId: c.versionId,
      versionNumber: c.versionNumber,
      chunkIndex: c.chunkIndex,
      pageNumber: c.pageNumber,
      sectionTitle: c.sectionTitle,
      content: c.content,
      sourceLocation: c.sourceLocation,
      sourceLabel: c.sourceLabel,
      vectorSimilarity: c.vectorSimilarity,
      lexicalScore: c.lexicalScore,
      vectorRank: c.vectorRank,
      lexicalRank: c.lexicalRank,
      rrfScore: Number(c.rrfScore.toFixed(6)),
      rerankScore,
      combinedScore,
    };
  });

  scored.sort((a, b) => b.combinedScore - a.combinedScore || b.rrfScore - a.rrfScore);

  // Deduplicate exact content duplicates or near-identical overlapping slices from same version+page
  const kept: Array<{ chunk: RetrievedEvidenceChunk; tokens: Set<string>; hash: string }> = [];
  const rawHashMap = new Map(candidates.map((c) => [c.chunkId, c.contentHash]));

  for (const candidate of scored) {
    const hash = rawHashMap.get(candidate.chunkId) ?? candidate.chunkId;
    const tokens = normalizeTokensForOverlap(candidate.content);

    const isDup = kept.some((existing) => {
      if (existing.hash === hash) return true;
      if (
        existing.chunk.versionId === candidate.versionId &&
        existing.chunk.pageNumber === candidate.pageNumber &&
        tokenContainmentRatio(tokens, existing.tokens) >= 0.9
      ) {
        return true;
      }
      return false;
    });

    if (!isDup) {
      kept.push({ chunk: candidate, tokens, hash });
    }
  }

  return kept.map((k) => k.chunk);
}

/**
 * Multi-signal evidence gate combining semantic similarity, dual-branch (dense + lexical)
 * agreement, word-boundary keyword coverage, rare-anchor presence, and query-intent diversity.
 */
export function selectEvidence(input: {
  query: string;
  candidates: readonly RetrievedEvidenceChunk[];
  topK: number;
  maxChunksPerDoc: number;
  minVectorSimilarity: number;
}): EvidenceSelectionResult {
  if (input.candidates.length === 0) {
    return {
      sufficient: false,
      selected: [],
      reasons: ["No matching active chunks were retrieved for the selected documents."],
      matchedAnchors: [],
      missingAnchors: [],
    };
  }

  const anchors = extractQueryAnchors(input.query);
  const perDocCount = new Map<string, number>();
  const filtered: RetrievedEvidenceChunk[] = [];

  const candidatePoolLimit =
    anchors.intent === "summary" || anchors.intent === "comparison"
      ? Math.max(input.topK * 2, input.topK + 4)
      : input.topK;

  for (const c of input.candidates) {
    const sim = c.vectorSimilarity;
    const hayLower = `${c.sectionTitle ?? ""} ${c.content}`.toLowerCase();
    const matchedTerms = anchors.meaningfulTerms.filter((t) =>
      hasWordBoundaryMatch(hayLower, t)
    ).length;
    const termCoverage =
      anchors.meaningfulTerms.length > 0 ? matchedTerms / anchors.meaningfulTerms.length : 0;

    // For broad summary queries with few specific keywords, allow semantic retrieval above a relaxed floor
    const effectiveSimFloor =
      anchors.intent === "summary"
        ? Math.max(0.2, input.minVectorSimilarity - 0.06)
        : input.minVectorSimilarity;

    const semanticPass = sim !== null && sim >= effectiveSimFloor;
    const strongLexicalPass = c.lexicalRank !== null && termCoverage >= 0.34;
    if (!semanticPass && !strongLexicalPass) {
      continue;
    }

    const docSeen = perDocCount.get(c.documentId) ?? 0;
    if (docSeen >= input.maxChunksPerDoc) {
      continue;
    }
    perDocCount.set(c.documentId, docSeen + 1);
    filtered.push(c);
    if (filtered.length >= candidatePoolLimit) {
      break;
    }
  }

  if (filtered.length === 0) {
    // Graceful fallback ONLY for broad summary queries when semantic candidates exist
    if (anchors.intent === "summary" && input.candidates.length > 0) {
      const summaryFallback = input.candidates.slice(0, Math.min(input.topK, 4));
      return {
        sufficient: true,
        selected: summaryFallback,
        reasons: [],
        matchedAnchors: [],
        missingAnchors: [],
      };
    }

    return {
      sufficient: false,
      selected: [],
      reasons: [
        "Retrieved chunks fell below both semantic relevance and keyword overlap thresholds.",
      ],
      matchedAnchors: [],
      missingAnchors: [...anchors.rareAnchors],
    };
  }

  // Spread summary / multi-section queries across distinct pages/sections when possible
  let orderedSelected = filtered;
  if ((anchors.intent === "summary" || anchors.intent === "comparison") && filtered.length > 2) {
    const seenPageBucket = new Set<string>();
    const diverseFirst: RetrievedEvidenceChunk[] = [];
    const remaining: RetrievedEvidenceChunk[] = [];
    for (const c of filtered) {
      const bucket = `${c.documentId}:${c.pageNumber}`;
      if (!seenPageBucket.has(bucket)) {
        seenPageBucket.add(bucket);
        diverseFirst.push(c);
      } else {
        remaining.push(c);
      }
    }
    orderedSelected = [...diverseFirst, ...remaining].slice(0, input.topK);
  }

  // Evaluate multi-signal confidence across selected evidence
  const combinedHaystack = orderedSelected
    .map((c) => `${c.documentTitle} ${c.sectionTitle ?? ""} ${c.content}`)
    .join(" ")
    .toLowerCase();

  const matchedAnchors = anchors.rareAnchors.filter((a) =>
    hasWordBoundaryMatch(combinedHaystack, a)
  );
  const missingAnchors = anchors.rareAnchors.filter(
    (a) => !hasWordBoundaryMatch(combinedHaystack, a)
  );

  const matchedMeaningful = anchors.meaningfulTerms.filter((t) =>
    hasWordBoundaryMatch(combinedHaystack, t)
  ).length;
  const overallTermCoverage =
    anchors.meaningfulTerms.length > 0 ? matchedMeaningful / anchors.meaningfulTerms.length : 0;

  const top = orderedSelected[0]!;
  const maxSim = Math.max(...orderedSelected.map((c) => c.vectorSimilarity ?? 0));
  const hasDualConsensus = orderedSelected.some(
    (c) => c.vectorRank !== null && c.lexicalRank !== null
  );

  const reasons: string[] = [];

  // Critical anchor check: e.g. user asks about 2029 or MarsCorp when documents only discuss 2026
  if (anchors.rareAnchors.length > 0 && matchedAnchors.length === 0 && maxSim < 0.72) {
    reasons.push(
      `None of the key query identifiers (${missingAnchors.slice(0, 4).join(", ")}) appeared in the selected documents.`
    );
    return {
      sufficient: false,
      selected: orderedSelected.slice(0, 3),
      reasons,
      matchedAnchors,
      missingAnchors,
    };
  }

  const strongConfidence =
    anchors.intent === "summary" ||
    (hasDualConsensus &&
      (maxSim >= input.minVectorSimilarity * 0.85 || overallTermCoverage >= 0.4)) ||
    maxSim >= Math.max(0.36, input.minVectorSimilarity + 0.06) ||
    (top.lexicalRank !== null && overallTermCoverage >= 0.5);

  if (!strongConfidence) {
    reasons.push(
      "Evidence confidence is weak: neither strong semantic similarity nor substantial keyword coverage was achieved."
    );
    return {
      sufficient: false,
      selected: orderedSelected,
      reasons,
      matchedAnchors,
      missingAnchors,
    };
  }

  return {
    sufficient: true,
    selected: orderedSelected,
    reasons: [],
    matchedAnchors,
    missingAnchors,
  };
}
