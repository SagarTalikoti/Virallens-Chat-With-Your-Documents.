const ENGLISH_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "if",
  "then",
  "else",
  "when",
  "what",
  "which",
  "who",
  "whom",
  "whose",
  "where",
  "why",
  "how",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "am",
  "do",
  "does",
  "did",
  "has",
  "have",
  "had",
  "can",
  "could",
  "will",
  "would",
  "shall",
  "should",
  "may",
  "might",
  "must",
  "in",
  "on",
  "at",
  "by",
  "for",
  "from",
  "with",
  "about",
  "into",
  "through",
  "during",
  "before",
  "after",
  "to",
  "of",
  "as",
  "this",
  "that",
  "these",
  "those",
  "there",
  "their",
  "they",
  "it",
  "its",
  "we",
  "our",
  "you",
  "your",
  "me",
  "my",
  "any",
  "all",
  "some",
  "many",
  "much",
  "more",
  "most",
  "tell",
  "explain",
  "summarize",
  "summary",
  "list",
  "describe",
  "compare",
  "show",
  "find",
  "give",
  "please",
  "according",
  "document",
  "documents",
  "file",
  "files",
  "uploaded",
  "report",
  "section",
  "page",
]);

const SENTENCE_STARTER_WORDS = new Set([
  "What",
  "Where",
  "When",
  "Why",
  "How",
  "Who",
  "Which",
  "Explain",
  "Summarize",
  "Describe",
  "Compare",
  "List",
  "Tell",
  "Find",
  "Show",
  "Give",
  "Does",
  "Did",
  "Is",
  "Are",
  "Was",
  "Were",
  "Can",
  "Could",
  "Would",
  "Should",
  "According",
  "Based",
  "Please",
]);

export interface QueryAnchors {
  normalizedQuery: string;
  meaningfulTerms: string[];
  rareAnchors: string[];
}

/**
 * Normalizes whitespace and control characters without altering user intent, codes, or casing.
 */
export function normalizeUserQuery(raw: string): string {
  return raw
    .split("\u0000")
    .join("")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractQueryAnchors(rawQuery: string): QueryAnchors {
  const normalizedQuery = normalizeUserQuery(rawQuery);
  const rawTokens = normalizedQuery.match(/[A-Za-z0-9][A-Za-z0-9_.-]*/g) ?? [];

  const meaningfulSet = new Set<string>();
  const rareSet = new Set<string>();

  for (let i = 0; i < rawTokens.length; i++) {
    const token = rawTokens[i]!.replace(/[.,;:!?]+$/, "");
    if (!token) continue;
    const lower = token.toLowerCase();

    if (lower.length >= 2 && !ENGLISH_STOPWORDS.has(lower)) {
      meaningfulSet.add(lower);
    }

    // Extract specific numbers/years (>= 3 chars or currency), hyphenated/underscored codes, or acronyms
    const hasDigit = /\d/.test(token);
    const isCodeLike = /[-_]/.test(token) && token.length >= 3;
    const isAllCapsAcronym = /^[A-Z]{2,8}$/.test(token);
    const isMidSentenceProperNoun =
      i > 0 &&
      /^[A-Z][a-zA-Z0-9]{2,}$/.test(token) &&
      !SENTENCE_STARTER_WORDS.has(token) &&
      !ENGLISH_STOPWORDS.has(lower);

    if (
      (hasDigit && token.length >= 3) ||
      isCodeLike ||
      isAllCapsAcronym ||
      isMidSentenceProperNoun
    ) {
      rareSet.add(lower);
    }
  }

  return {
    normalizedQuery,
    meaningfulTerms: [...meaningfulSet],
    rareAnchors: [...rareSet],
  };
}

/**
 * Builds a PostgreSQL to_tsquery-safe OR query from sanitized alphanumeric stems
 * so multi-word natural language questions still recall partial keyword matches.
 */
export function buildOrTsQueryString(meaningfulTerms: readonly string[]): string | null {
  const sanitized = meaningfulTerms
    .flatMap((t) => t.split(/[-_.]+/))
    .map((part) => part.replace(/[^a-z0-9]/gi, "").toLowerCase())
    .filter((part) => part.length >= 2);

  const unique = [...new Set(sanitized)].slice(0, 16);
  if (unique.length === 0) return null;
  return unique.join(" | ");
}
