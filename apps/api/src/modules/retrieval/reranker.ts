import { extractQueryAnchors, hasWordBoundaryMatch } from "./query-processor.js";
import type { RawHybridCandidate, RerankerProvider, RerankScore } from "./retrieval.types.js";

function looksLikeExplanatoryProse(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 70) return false;
  // Penalize Markdown pipe-only table rows with no accompanying prose explanation
  const lines = trimmed.split(/\r?\n/);
  const tableLines = lines.filter((l) => l.trim().startsWith("|")).length;
  if (tableLines >= Math.max(2, lines.length - 1)) {
    return false;
  }
  return /[.!?]\s+[A-Z]|\b(?:is|are|refers?\s+to|means?|tracks?|monitors?|enables?|works?\s+by|provides?|consists?\s+of)\b/i.test(
    trimmed
  );
}

function isPurelySparseTableOrHeaderSnippet(text: string): boolean {
  const trimmed = text.trim();
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return true;
  const pipeLines = lines.filter((l) => l.trim().startsWith("|")).length;
  if (pipeLines === lines.length) return true;
  // Detect TOC / dot-leader or short heading-only fragments
  const words = trimmed.match(/\b[A-Za-z0-9]{2,}\b/g) ?? [];
  return words.length < 12;
}

/**
 * Deterministic intent-aware word-boundary, phrase, header, and dual-branch consensus reranker.
 * Can be swapped cleanly with any hosted RerankerProvider implementation.
 */
export class HeuristicLexicalReranker implements RerankerProvider {
  public readonly providerName = "heuristic-lexical-structural";

  rerank(query: string, candidates: readonly RawHybridCandidate[]): Promise<RerankScore[]> {
    const anchors = extractQueryAnchors(query);
    const totalTerms = Math.max(1, anchors.meaningfulTerms.length);
    const totalRare = anchors.rareAnchors.length;
    const totalPhrases = anchors.phrases.length;

    const scores: RerankScore[] = candidates.map((c) => {
      const sectionLower = (c.sectionTitle ?? "").toLowerCase();
      const contentLower = c.content.toLowerCase();
      const hayLower = `${sectionLower} ${contentLower}`;

      let termHits = 0;
      let sectionTermHits = 0;
      for (const term of anchors.meaningfulTerms) {
        if (hasWordBoundaryMatch(hayLower, term)) {
          termHits += 1;
        }
        if (sectionLower && hasWordBoundaryMatch(sectionLower, term)) {
          sectionTermHits += 1;
        }
      }

      let rareHits = 0;
      for (const anchor of anchors.rareAnchors) {
        if (hasWordBoundaryMatch(hayLower, anchor)) {
          rareHits += 1;
        }
      }

      let phraseHits = 0;
      for (const phrase of anchors.phrases) {
        if (hayLower.includes(phrase)) {
          phraseHits += 1;
        }
      }

      const termCoverage = termHits / totalTerms;
      const sectionBonus = sectionLower ? Math.min(0.06, (sectionTermHits / totalTerms) * 0.06) : 0;
      const phraseBonus = totalPhrases > 0 ? Math.min(0.1, (phraseHits / totalPhrases) * 0.1) : 0;
      const rareCoverage = totalRare > 0 ? rareHits / totalRare : 0;
      const dualBranchBonus = c.vectorRank !== null && c.lexicalRank !== null ? 0.12 : 0;
      const vectorSignal = Math.max(0, c.vectorSimilarity ?? 0);

      // Intent-aware passage quality adjustment:
      // For conceptual definitions, explanations, pros/cons, and analysis, favor rich explanatory prose
      // over sparse isolated keyword mentions in a table cell or short heading/TOC line.
      let intentQualityAdj = 0;
      if (
        anchors.intent === "definition" ||
        anchors.intent === "analytical" ||
        anchors.intent === "pros_cons"
      ) {
        if (looksLikeExplanatoryProse(c.content)) {
          intentQualityAdj += 0.08;
        } else if (isPurelySparseTableOrHeaderSnippet(c.content)) {
          intentQualityAdj -= 0.16;
        }
      } else if (anchors.intent === "numerical" || anchors.intent === "comparison") {
        if (/\d/.test(c.content) || c.content.includes("|")) {
          intentQualityAdj += 0.06;
        }
      }

      const rawScore =
        vectorSignal * 0.38 +
        termCoverage * 0.22 +
        rareCoverage * 0.12 +
        phraseBonus +
        sectionBonus +
        dualBranchBonus +
        intentQualityAdj;

      const score = Number(Math.min(1, Math.max(0, rawScore)).toFixed(6));

      return {
        chunkId: c.chunkId,
        score,
      };
    });

    return Promise.resolve(scores);
  }
}
