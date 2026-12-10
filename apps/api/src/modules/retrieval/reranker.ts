import { extractQueryAnchors } from "./query-processor.js";
import type { RawHybridCandidate, RerankerProvider, RerankScore } from "./retrieval.types.js";

/**
 * Deterministic exact-term, header, and dual-branch consensus reranker (zero local ML models).
 * Can be swapped cleanly with any hosted RerankerProvider implementation.
 */
export class HeuristicLexicalReranker implements RerankerProvider {
  public readonly providerName = "heuristic-lexical-structural";

  rerank(query: string, candidates: readonly RawHybridCandidate[]): Promise<RerankScore[]> {
    const anchors = extractQueryAnchors(query);
    const totalTerms = Math.max(1, anchors.meaningfulTerms.length);
    const totalRare = anchors.rareAnchors.length;

    const scores: RerankScore[] = candidates.map((c) => {
      const hayLower = `${c.sectionTitle ?? ""} ${c.content}`.toLowerCase();

      let termHits = 0;
      for (const term of anchors.meaningfulTerms) {
        if (hayLower.includes(term)) {
          termHits += 1;
        }
      }

      let rareHits = 0;
      for (const anchor of anchors.rareAnchors) {
        if (hayLower.includes(anchor)) {
          rareHits += 1;
        }
      }

      const termCoverage = termHits / totalTerms;
      const rareCoverage = totalRare > 0 ? rareHits / totalRare : 0;
      const dualBranchBonus = c.vectorRank !== null && c.lexicalRank !== null ? 0.18 : 0;
      const vectorSignal = Math.max(0, c.vectorSimilarity ?? 0);

      const score = Number(
        Math.min(
          1,
          vectorSignal * 0.45 + termCoverage * 0.3 + rareCoverage * 0.15 + dualBranchBonus
        ).toFixed(6)
      );

      return {
        chunkId: c.chunkId,
        score,
      };
    });

    return Promise.resolve(scores);
  }
}
