export type QueryIntent =
  | "definition"
  | "summary"
  | "comparison"
  | "pros_cons"
  | "procedure"
  | "numerical"
  | "analytical"
  | "general";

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
  "overview",
  "list",
  "describe",
  "compare",
  "comparison",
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
  "chapter",
  "part",
  "details",
  "detail",
  "main",
  "key",
  "points",
  "point",
  "information",
  "info",
]);

const GENERIC_PROPER_NOUN_EXCLUSIONS = new Set([
  "advantages",
  "disadvantages",
  "benefits",
  "drawbacks",
  "pros",
  "cons",
  "risks",
  "limitations",
  "summary",
  "overview",
  "introduction",
  "conclusion",
  "comparison",
  "analysis",
  "table",
  "figure",
  "section",
  "chapter",
  "appendix",
  "example",
  "examples",
  "features",
  "steps",
  "process",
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
  "Analyze",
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
  "Define",
  "Why",
]);

export interface QueryAnchors {
  normalizedQuery: string;
  intent: QueryIntent;
  meaningfulTerms: string[];
  rareAnchors: string[];
  phrases: string[];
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

/**
 * Classifies user query intent dynamically using general linguistic cues across any topic.
 */
export function classifyQueryIntent(normalizedQuery: string): QueryIntent {
  const q = normalizedQuery.toLowerCase();

  if (
    /\b(?:compare|comparison|versus|vs\.?|difference(?:s)?\s+between|distinguish|contrast)\b/.test(
      q
    )
  ) {
    return "comparison";
  }
  if (
    /\b(?:advantages?|disadvantages?|pros\s+and\s+cons|benefits?|drawbacks?|risks?|limitations?|trade-?offs?)\b/.test(
      q
    )
  ) {
    return "pros_cons";
  }
  if (
    /\b(?:summarize|summary|overview|tldr|tl;dr|key\s+takeaways?|main\s+points?|what\s+is\s+this\s+(?:document|file|pdf|report)\s+about)\b/.test(
      q
    )
  ) {
    return "summary";
  }
  if (
    /\b(?:how\s+(?:to|do|does|can|is\s+it\s+done)|steps?|procedure|workflow|process\s+(?:to|for|of)|implement|configure|setup)\b/.test(
      q
    )
  ) {
    return "procedure";
  }
  if (
    /\b(?:how\s+much|how\s+many|what\s+percentage|total\s+|sum\s+of|average\s+|count\s+of|what\s+(?:is|was|are|were)\s+(?:the\s+)?(?:[\w-]+\s+){0,2}(?:revenue|price|cost|budget|fee|date|deadline|duration|rate|amount|number|margin|sla))\b/.test(
      q
    )
  ) {
    return "numerical";
  }
  if (
    /\b(?:what\s+is|what\s+are|define|definition|meaning\s+of|explain|what\s+does\s+.+\s+mean)\b/.test(
      q
    )
  ) {
    return "definition";
  }
  if (/\b(?:why|analyze|analysis|implications?|impact|evaluate|reasoning|cause|effect)\b/.test(q)) {
    return "analytical";
  }
  return "general";
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Checks whether a term matches on token/word boundaries (avoiding traps like "rate" inside "strategy").
 */
export function hasWordBoundaryMatch(haystackLower: string, termLower: string): boolean {
  if (!termLower || !haystackLower) return false;
  if (termLower.includes("-") || termLower.includes("_") || termLower.includes(".")) {
    return haystackLower.includes(termLower);
  }
  const escaped = escapeRegexLiteral(termLower);
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:s|es|ed|ing)?(?:$|[^a-z0-9])`, "i");
  return pattern.test(haystackLower);
}

export function extractQueryAnchors(rawQuery: string): QueryAnchors {
  const normalizedQuery = normalizeUserQuery(rawQuery);
  const intent = classifyQueryIntent(normalizedQuery);
  const rawTokens = normalizedQuery.match(/[A-Za-z0-9][A-Za-z0-9_.-]*/g) ?? [];

  const meaningfulOrdered: string[] = [];
  const meaningfulSet = new Set<string>();
  const rareSet = new Set<string>();

  for (let i = 0; i < rawTokens.length; i++) {
    const token = rawTokens[i]!.replace(/[.,;:!?]+$/, "");
    if (!token) continue;
    const lower = token.toLowerCase();

    if (lower.length >= 2 && !ENGLISH_STOPWORDS.has(lower)) {
      if (!meaningfulSet.has(lower)) {
        meaningfulOrdered.push(lower);
      }
      meaningfulSet.add(lower);
    }

    // Extract specific numbers/years (>= 3 chars), hyphenated/underscored codes, acronyms, or domain entities
    const hasDigit = /\d/.test(token);
    const isCodeLike = /[-_]/.test(token) && token.length >= 3;
    const isAllCapsAcronym = /^[A-Z]{2,8}$/.test(token);
    const isMidSentenceProperNoun =
      i > 0 &&
      /^[A-Z][a-zA-Z0-9]{2,}$/.test(token) &&
      !SENTENCE_STARTER_WORDS.has(token) &&
      !ENGLISH_STOPWORDS.has(lower) &&
      !GENERIC_PROPER_NOUN_EXCLUSIONS.has(lower);

    if (
      (hasDigit && token.length >= 3) ||
      isCodeLike ||
      isAllCapsAcronym ||
      isMidSentenceProperNoun
    ) {
      rareSet.add(lower);
    }
  }

  // Extract consecutive 2-word meaningful phrases for proximity matching
  const phrases: string[] = [];
  for (let i = 0; i < meaningfulOrdered.length - 1; i++) {
    phrases.push(`${meaningfulOrdered[i]} ${meaningfulOrdered[i + 1]}`);
  }

  return {
    normalizedQuery,
    intent,
    meaningfulTerms: meaningfulOrdered,
    rareAnchors: [...rareSet],
    phrases: [...new Set(phrases)].slice(0, 6),
  };
}

/**
 * Detects whether a question relies on prior conversation context (anaphora or terse follow-up).
 */
export function needsConversationContext(rawQuery: string): boolean {
  const normalized = normalizeUserQuery(rawQuery);
  const lower = normalized.toLowerCase();
  if (
    /\b(?:it|its|itself|they|them|their|theirs|these|those|this|that|such|above|previous|earlier|former|latter)\b/.test(
      lower
    )
  ) {
    return true;
  }
  if (
    /^(?:and\b|what about\b|how about\b|why\b|explain more\b|elaborate\b|tell me more\b)/.test(
      lower
    )
  ) {
    return true;
  }
  const anchors = extractQueryAnchors(normalized);
  return anchors.meaningfulTerms.length <= 2 && anchors.intent !== "summary";
}

/**
 * Deterministic fallback for resolving elliptical follow-up queries using recent user messages.
 */
export function buildHeuristicFollowupQuery(
  rawQuery: string,
  history: ReadonlyArray<{ role: "user" | "assistant"; content: string }>
): string {
  const normalized = normalizeUserQuery(rawQuery);
  if (!needsConversationContext(normalized) || history.length === 0) {
    return normalized;
  }

  const prevUserMessages = history.filter((h) => h.role === "user");
  const lastUserMsg = prevUserMessages[prevUserMessages.length - 1]?.content ?? "";
  const prevAnchors = extractQueryAnchors(lastUserMsg);
  const currentAnchors = extractQueryAnchors(normalized);
  const missingTopicTerms = prevAnchors.meaningfulTerms
    .filter((term) => !currentAnchors.meaningfulTerms.includes(term))
    .slice(0, 5);

  if (missingTopicTerms.length === 0) {
    return normalized;
  }
  return `${normalized} (${missingTopicTerms.join(" ")})`;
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
