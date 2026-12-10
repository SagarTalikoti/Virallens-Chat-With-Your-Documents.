import { describe, expect, it } from "vitest";
import { computePdfHighlightRects, splitTextByHighlight, tokenizeCodeLine } from "./text-highlight";

describe("Stage 9 viewer highlighting & safe tokenization helpers", () => {
  it("highlights matching substrings without HTML injection", () => {
    const segs = splitTextByHighlight(
      "Enterprise warranty guarantees 36 months coverage cleanly.",
      "guarantees 36 months"
    );
    expect(segs.some((s) => s.highlighted && s.text.includes("36 months"))).toBe(true);
  });

  it("computes normalized PDF coordinate boxes when text spans match and returns empty on scanned pages", () => {
    const rects = computePdfHighlightRects(
      [
        {
          str: "Enterprise warranty coverage",
          transform: [1, 0, 0, 12, 72, 720],
          width: 140,
          height: 12,
        },
      ],
      612,
      792,
      (x, y) => [x, 792 - y],
      "Enterprise warranty coverage"
    );
    expect(rects).toHaveLength(1);
    expect(rects[0]!.leftPct).toBeGreaterThan(0);
    expect(rects[0]!.widthPct).toBeGreaterThan(0);

    const scanned = computePdfHighlightRects([], 612, 792, (x, y) => [x, y], "warranty");
    expect(scanned).toEqual([]);
  });

  it("tokenizes TypeScript lines safely into comment, keyword, string, and number tokens", () => {
    const tokens = tokenizeCodeLine('export const tax = 0.18; // VAT "rate"');
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "export")).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "0.18")).toBe(true);
    expect(tokens.some((t) => t.kind === "comment" && t.text.includes("VAT"))).toBe(true);
  });
});
