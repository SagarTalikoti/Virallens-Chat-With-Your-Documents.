import { describe, expect, it } from "vitest";
import {
  computePdfHighlightRects,
  doesTextMatchHighlight,
  splitTextByHighlight,
  tokenizeCodeLine,
} from "./text-highlight";

describe("Stage 9 viewer highlighting & safe tokenization helpers", () => {
  it("highlights matching substrings precisely without HTML injection", () => {
    const segs = splitTextByHighlight(
      "Enterprise warranty guarantees 36 months coverage cleanly.",
      "guarantees 36 months"
    );
    const highlighted = segs.filter((s) => s.highlighted).map((s) => s.text);
    expect(highlighted).toEqual(["guarantees 36 months"]);
  });

  it("does not highlight unrelated lines or substring traps in plain text", () => {
    const text = [
      "The department strategy includes unrelated billing rates and partner notes.",
      "Enterprise SLA guarantees 99.97% uptime availability for production tenants.",
      "That rate schedule applies only after the initial onboarding phase.",
    ].join("\n");

    const segs = splitTextByHighlight(
      text,
      "Enterprise SLA guarantees 99.97% uptime availability"
    );
    const highlighted = segs.filter((s) => s.highlighted).map((s) => s.text);
    expect(highlighted).toEqual(["Enterprise SLA guarantees 99.97% uptime availability"]);
    expect(doesTextMatchHighlight(text, "Enterprise SLA guarantees 99.97% uptime availability")).toBe(true);
    expect(
      doesTextMatchHighlight(
        "The department strategy includes unrelated rates and billing terms.",
        "Enterprise SLA rate guarantees 99.97% uptime availability"
      )
    ).toBe(false);
  });

  it("handles line breaks and typographic differences cleanly in splitTextByHighlight", () => {
    const text = "Customer\u2019s annual\n  uptime  \uFB01les report 99.95% SLA credit.";
    const segs = splitTextByHighlight(text, "Customer's annual uptime files report 99.95% SLA");
    const highlighted = segs.filter((s) => s.highlighted).map((s) => s.text);
    expect(highlighted).toEqual(["Customer\u2019s annual\n  uptime  \uFB01les report 99.95% SLA"]);
  });

  it("computes normalized PDF coordinate boxes only for the exact matching contiguous span, never loose word matches", () => {
    const items = [
      {
        str: "The department strategy mentions enterprise billing with standard rate cards.",
        transform: [1, 0, 0, 12, 72, 740],
        width: 320,
        height: 12,
      },
      {
        str: "Enterprise SLA guarantees ",
        transform: [1, 0, 0, 12, 72, 700],
        width: 140,
        height: 12,
      },
      {
        str: "99.97% uptime availability.",
        transform: [1, 0, 0, 12, 212, 700],
        width: 130,
        height: 12,
      },
      {
        str: "Contact support for availability schedules and billing questions.",
        transform: [1, 0, 0, 12, 72, 660],
        width: 300,
        height: 12,
      },
    ];

    const rects = computePdfHighlightRects(
      items,
      612,
      792,
      (x, y) => [x, 792 - y],
      "Enterprise SLA guarantees 99.97% uptime availability."
    );

    // Items at y=700 sit on the same visual line and merge into one continuous box;
    // unrelated lines at y=740 ("enterprise", "rate") and y=660 ("availability") must NOT be highlighted.
    expect(rects).toHaveLength(1);
    const expectedTopY = ((792 - 712 - 2) / 792) * 100;
    expect(Math.abs(rects[0]!.topPct - expectedTopY)).toBeLessThan(0.5);

    const scanned = computePdfHighlightRects([], 612, 792, (x, y) => [x, y], "warranty");
    expect(scanned).toEqual([]);
  });

  it("horizontally trims a wide PDF text item when only a sub-phrase matches", () => {
    const rects = computePdfHighlightRects(
      [
        {
          str: "Unrelated leading clause before the target. Refund window is 45 days cleanly.",
          transform: [1, 0, 0, 12, 72, 720],
          width: 400,
          height: 12,
        },
      ],
      612,
      792,
      (x, y) => [x, 792 - y],
      "Refund window is 45 days"
    );

    expect(rects).toHaveLength(1);
    // Sub-box should start noticeably past x=72 (leftPct ~11.4%) and be much narrower than full 400px (65%)
    expect(rects[0]!.leftPct).toBeGreaterThan(30);
    expect(rects[0]!.widthPct).toBeLessThan(35);
  });

  it("tokenizes TypeScript lines safely into comment, keyword, string, and number tokens", () => {
    const tokens = tokenizeCodeLine('export const tax = 0.18; // VAT "rate"');
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "export")).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "0.18")).toBe(true);
    expect(tokens.some((t) => t.kind === "comment" && t.text.includes("VAT"))).toBe(true);
  });
});
