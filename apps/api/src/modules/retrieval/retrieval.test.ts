import { describe, expect, it } from "vitest";
import { mergeAndDeduplicateCandidates, selectEvidence } from "./evidence-selector.js";
import {
  buildHeuristicFollowupQuery,
  buildOrTsQueryString,
  classifyQueryIntent,
  extractQueryAnchors,
  needsConversationContext,
  normalizeUserQuery,
} from "./query-processor.js";
import { HeuristicLexicalReranker } from "./reranker.js";
import type { RawHybridCandidate } from "./retrieval.types.js";

function makeCandidate(overrides: Partial<RawHybridCandidate>): RawHybridCandidate {
  return {
    chunkId: "00000000-0000-4000-8000-000000000001",
    documentId: "00000000-0000-4000-8000-000000000010",
    documentTitle: "Annual Report",
    versionId: "00000000-0000-4000-8000-000000000100",
    versionNumber: 1,
    chunkIndex: 0,
    pageNumber: 1,
    sectionTitle: "Financials",
    content: "Q1 2026 net revenue was $4.2M with 31% gross margin.",
    contentHash: "a".repeat(64),
    sourceLocation: { kind: "page", pageNumber: 1 },
    sourceLabel: "Page 1",
    vectorSimilarity: 0.72,
    lexicalScore: 0.5,
    vectorRank: 1,
    lexicalRank: 1,
    rrfScore: 1 / 61 + 1 / 61,
    ...overrides,
  };
}

describe("Query processing, RRF fusion, reranking & evidence selection (Stage 8)", () => {
  it("normalizes whitespace without changing codes and extracts rare anchors", () => {
    expect(normalizeUserQuery("  What   is   SKU-88412 \n\t in  2026?  ")).toBe(
      "What is SKU-88412 in 2026?"
    );

    const anchors = extractQueryAnchors("What is SKU-88412 revenue at Acme in 2029?");
    expect(anchors.meaningfulTerms).toContain("sku-88412");
    expect(anchors.meaningfulTerms).toContain("revenue");
    expect(anchors.rareAnchors).toContain("sku-88412");
    expect(anchors.rareAnchors).toContain("acme");
    expect(anchors.rareAnchors).toContain("2029");
    expect(anchors.rareAnchors).not.toContain("what");

    const tsOr = buildOrTsQueryString(anchors.meaningfulTerms);
    expect(tsOr).toContain("sku | 88412");
    expect(tsOr).toContain("revenue");
  });

  it("deduplicates identical hashes and overlapping excerpts on the same page", async () => {
    const c1 = makeCandidate({
      chunkId: "00000000-0000-4000-8000-000000000001",
      content: "Tenant encryption keys are strictly isolated across accounts in Virallens storage.",
      contentHash: "1".repeat(64),
      rrfScore: 0.032,
      vectorSimilarity: 0.85,
    });
    const c2SameOverlap = makeCandidate({
      chunkId: "00000000-0000-4000-8000-000000000002",
      chunkIndex: 1,
      content:
        "Tenant encryption keys are strictly isolated across accounts in Virallens storage buckets.",
      contentHash: "2".repeat(64),
      rrfScore: 0.025,
      vectorSimilarity: 0.78,
    });
    const c3DistinctPage = makeCandidate({
      chunkId: "00000000-0000-4000-8000-000000000003",
      pageNumber: 3,
      content: "Backups run daily across encrypted volumes.",
      contentHash: "3".repeat(64),
      rrfScore: 0.02,
      vectorSimilarity: 0.65,
      sourceLocation: { kind: "page", pageNumber: 3 },
      sourceLabel: "Page 3",
    });

    const reranker = new HeuristicLexicalReranker();
    const rerankScores = await reranker.rerank("encryption keys isolated", [
      c1,
      c2SameOverlap,
      c3DistinctPage,
    ]);
    const deduped = mergeAndDeduplicateCandidates(
      [c1, c2SameOverlap, c3DistinctPage],
      rerankScores
    );

    expect(deduped).toHaveLength(2);
    expect(deduped.map((d) => d.chunkId)).toEqual([c1.chunkId, c3DistinctPage.chunkId]);
  });

  it("rejects evidence when critical query anchors are missing or confidence is weak", async () => {
    const candidatesRaw = [
      makeCandidate({
        content: "Q1 2026 net revenue for Acme Corp reached $4.2M.",
        vectorSimilarity: 0.52,
        vectorRank: 1,
        lexicalRank: 1,
      }),
    ];
    const reranked = mergeAndDeduplicateCandidates(
      candidatesRaw,
      await new HeuristicLexicalReranker().rerank(
        "What was the 2029 revenue for MarsCorp?",
        candidatesRaw
      )
    );

    const missingAnchorsRes = selectEvidence({
      query: "What was the 2029 revenue for MarsCorp?",
      candidates: reranked,
      topK: 5,
      maxChunksPerDoc: 4,
      minVectorSimilarity: 0.28,
    });
    expect(missingAnchorsRes.sufficient).toBe(false);
    expect(missingAnchorsRes.missingAnchors).toContain("2029");
    expect(missingAnchorsRes.missingAnchors).toContain("marscorp");

    const weakOnly = mergeAndDeduplicateCandidates(
      [
        makeCandidate({
          content: "General introduction paragraph about company culture.",
          vectorSimilarity: 0.21,
          vectorRank: 1,
          lexicalRank: null,
          lexicalScore: null,
          rrfScore: 1 / 61,
        }),
      ],
      []
    );
    const weakRes = selectEvidence({
      query: "What are the indemnification caps?",
      candidates: weakOnly,
      topK: 5,
      maxChunksPerDoc: 4,
      minVectorSimilarity: 0.28,
    });
    expect(weakRes.sufficient).toBe(false);
    expect(weakRes.selected).toHaveLength(0);
  });

  it("accepts evidence with dual-branch support or high semantic + anchor alignment", async () => {
    const raw = [
      makeCandidate({
        content: "Annual recurring revenue reached $4.2M in Q1 2026.",
        vectorSimilarity: 0.78,
        vectorRank: 1,
        lexicalRank: 1,
      }),
    ];
    const merged = mergeAndDeduplicateCandidates(
      raw,
      await new HeuristicLexicalReranker().rerank("What was revenue in Q1 2026?", raw)
    );
    const result = selectEvidence({
      query: "What was revenue in Q1 2026?",
      candidates: merged,
      topK: 5,
      maxChunksPerDoc: 4,
      minVectorSimilarity: 0.28,
    });
    expect(result.sufficient).toBe(true);
    expect(result.selected).toHaveLength(1);
    expect(result.matchedAnchors).toContain("2026");
  });

  it("classifies diverse question intents and resolves follow-up queries cleanly", () => {
    expect(classifyQueryIntent("What is clinical data governance?")).toBe("definition");
    expect(classifyQueryIntent("Summarize the uploaded engineering spec")).toBe("summary");
    expect(classifyQueryIntent("Compare Plan A versus Plan B")).toBe("comparison");
    expect(classifyQueryIntent("What are the advantages and risks?")).toBe("pros_cons");
    expect(classifyQueryIntent("Steps to configure SSO provisioning")).toBe("procedure");
    expect(classifyQueryIntent("How much did Q4 revenue grow?")).toBe("numerical");
    expect(classifyQueryIntent("Why did latency increase during failover?")).toBe("analytical");

    // Generic capitalized words like "Advantages" or "Summary" must not act as rare anchor rejections
    const anchors = extractQueryAnchors("Explain the Key Advantages of Distributed Caching");
    expect(anchors.rareAnchors).not.toContain("advantages");

    expect(needsConversationContext("What are its advantages?")).toBe(true);
    expect(needsConversationContext("What is distributed caching architecture?")).toBe(false);
    const expanded = buildHeuristicFollowupQuery("What are its advantages?", [
      { role: "user", content: "What is distributed caching?" },
    ]);
    expect(expanded).toContain("distributed");
    expect(expanded).toContain("caching");
  });

  it("ranks explanatory prose ahead of sparse table-only mentions for definition queries and diversifies summaries", async () => {
    const tableMentionOnly = makeCandidate({
      chunkId: "00000000-0000-4000-8000-000000000011",
      pageNumber: 2,
      content: "| Vendor | Feature |\n| --- | --- |\n| Acme | E-commerce price monitoring tool |",
      vectorSimilarity: 0.72,
      vectorRank: 1,
      lexicalRank: 2,
      rrfScore: 0.03,
    });
    const explanatoryParagraph = makeCandidate({
      chunkId: "00000000-0000-4000-8000-000000000012",
      pageNumber: 5,
      sectionTitle: "E-Commerce Price Monitoring",
      content:
        "E-commerce price monitoring refers to continuously tracking competitor product pricing, stock levels, and discount changes across online marketplaces so retailers can adjust pricing strategies dynamically.",
      vectorSimilarity: 0.74,
      vectorRank: 2,
      lexicalRank: 1,
      rrfScore: 0.03,
    });

    const reranker = new HeuristicLexicalReranker();
    const scores = await reranker.rerank("What is e-commerce price monitoring?", [
      tableMentionOnly,
      explanatoryParagraph,
    ]);
    const scoreMap = new Map(scores.map((s) => [s.chunkId, s.score]));
    expect(scoreMap.get(explanatoryParagraph.chunkId)!).toBeGreaterThan(
      scoreMap.get(tableMentionOnly.chunkId)!
    );

    const summaryCandidates = mergeAndDeduplicateCandidates(
      [
        makeCandidate({
          chunkId: "00000000-0000-4000-8000-000000000101",
          pageNumber: 1,
          content: "Executive overview introducing the annual platform transformation goals.",
          contentHash: "a".repeat(64),
          vectorSimilarity: 0.55,
        }),
        makeCandidate({
          chunkId: "00000000-0000-4000-8000-000000000102",
          pageNumber: 1,
          chunkIndex: 1,
          content: "Operational scope covers engineering, compliance, and customer support teams.",
          contentHash: "b".repeat(64),
          vectorSimilarity: 0.53,
        }),
        makeCandidate({
          chunkId: "00000000-0000-4000-8000-000000000103",
          pageNumber: 4,
          content: "Year-end conclusions highlight 38% latency reduction and full SOC 2 readiness.",
          contentHash: "c".repeat(64),
          sourceLocation: { kind: "page", pageNumber: 4 },
          sourceLabel: "Page 4",
          vectorSimilarity: 0.5,
        }),
      ],
      []
    );
    const summarySelection = selectEvidence({
      query: "Summarize this document",
      candidates: summaryCandidates,
      topK: 2,
      maxChunksPerDoc: 4,
      minVectorSimilarity: 0.28,
    });
    expect(summarySelection.sufficient).toBe(true);
    expect(summarySelection.selected.map((c) => c.pageNumber)).toEqual([1, 4]);
  });
});
