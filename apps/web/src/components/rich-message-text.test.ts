import { describe, expect, it } from "vitest";
import { sanitizeCleanAnswerText } from "./rich-message-text";

describe("sanitizeCleanAnswerText", () => {
  it("removes trailing numeric and evidence brackets while preserving clean structure", () => {
    const raw = [
      "### Project Overview",
      "- **Deadline**: Submissions close on Friday [1].",
      "- **Fee**: $250 processing fee applies [E1, E2].",
      "- Unverified note []",
    ].join("\n");

    expect(sanitizeCleanAnswerText(raw)).toBe(
      [
        "### Project Overview",
        "- **Deadline**: Submissions close on Friday.",
        "- **Fee**: $250 processing fee applies.",
        "- Unverified note",
      ].join("\n")
    );
  });

  it("preserves brackets inside inline code spans", () => {
    const raw = "Use `items[0]` when indexing rows [1].";
    expect(sanitizeCleanAnswerText(raw)).toBe("Use `items[0]` when indexing rows.");
  });
});
