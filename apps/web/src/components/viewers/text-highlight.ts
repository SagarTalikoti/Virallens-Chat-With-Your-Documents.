export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

export interface PdfHighlightRectPct {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface PositionedPdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

export interface CodeToken {
  text: string;
  kind: "comment" | "string" | "keyword" | "number" | "plain";
}

const CODE_KEYWORDS = new Set([
  "import",
  "from",
  "export",
  "default",
  "const",
  "let",
  "var",
  "function",
  "async",
  "await",
  "return",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "class",
  "interface",
  "type",
  "enum",
  "extends",
  "implements",
  "new",
  "try",
  "catch",
  "finally",
  "throw",
  "def",
  "func",
  "package",
  "struct",
  "SELECT",
  "FROM",
  "WHERE",
  "JOIN",
  "INSERT",
  "INTO",
  "VALUES",
  "UPDATE",
  "DELETE",
  "CREATE",
  "TABLE",
]);

const HIGHLIGHT_STOPWORDS = new Set([
  "about",
  "above",
  "after",
  "again",
  "against",
  "almost",
  "alone",
  "along",
  "already",
  "also",
  "although",
  "always",
  "among",
  "another",
  "around",
  "because",
  "before",
  "being",
  "below",
  "between",
  "both",
  "could",
  "document",
  "documents",
  "does",
  "doing",
  "done",
  "down",
  "during",
  "each",
  "either",
  "else",
  "enough",
  "even",
  "ever",
  "every",
  "file",
  "first",
  "from",
  "further",
  "have",
  "having",
  "here",
  "herself",
  "himself",
  "into",
  "itself",
  "just",
  "like",
  "many",
  "more",
  "most",
  "much",
  "must",
  "myself",
  "neither",
  "never",
  "none",
  "often",
  "only",
  "other",
  "others",
  "ours",
  "ourselves",
  "over",
  "page",
  "pages",
  "section",
  "shall",
  "sheet",
  "should",
  "since",
  "slide",
  "some",
  "still",
  "such",
  "table",
  "than",
  "that",
  "their",
  "theirs",
  "them",
  "themselves",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "though",
  "through",
  "thus",
  "under",
  "until",
  "upon",
  "used",
  "using",
  "very",
  "want",
  "well",
  "were",
  "what",
  "whatever",
  "when",
  "where",
  "whereas",
  "wherever",
  "whether",
  "which",
  "while",
  "whom",
  "whose",
  "will",
  "with",
  "within",
  "without",
  "would",
  "your",
  "yours",
  "yourself",
]);

function normalizeTypography(ch: string): string {
  switch (ch) {
    case "\uFB00":
      return "ff";
    case "\uFB01":
      return "fi";
    case "\uFB02":
      return "fl";
    case "\uFB03":
      return "ffi";
    case "\uFB04":
      return "ffl";
    case "\u2018":
    case "\u2019":
      return "'";
    case "\u201C":
    case "\u201D":
      return '"';
    case "\u2013":
    case "\u2014":
      return "-";
    default:
      return ch;
  }
}

interface NormalizedTextWithMap {
  norm: string;
  /** Maps each character index in `norm` to the starting character index in raw `text`. */
  origStartAt: number[];
  /** Maps each character index in `norm` to the exclusive ending character index in raw `text`. */
  origEndAt: number[];
}

function normalizeWithOffsetMap(text: string): NormalizedTextWithMap {
  let norm = "";
  const origStartAt: number[] = [];
  const origEndAt: number[] = [];
  let pendingSpaceStart: number | null = null;
  let pendingSpaceEnd = 0;

  for (let i = 0; i < text.length; i++) {
    const rawCh = text[i]!;
    if (/\s/.test(rawCh)) {
      if (norm.length > 0) {
        if (pendingSpaceStart === null) pendingSpaceStart = i;
        pendingSpaceEnd = i + 1;
      }
      continue;
    }

    if (pendingSpaceStart !== null) {
      norm += " ";
      origStartAt.push(pendingSpaceStart);
      origEndAt.push(pendingSpaceEnd);
      pendingSpaceStart = null;
    }

    const mapped = normalizeTypography(rawCh).toLowerCase();
    for (let k = 0; k < mapped.length; k++) {
      norm += mapped[k]!;
      origStartAt.push(i);
      origEndAt.push(i + 1);
    }
  }

  return { norm, origStartAt, origEndAt };
}

function normalizeExcerptString(excerpt?: string | null): string {
  if (!excerpt) return "";
  const trimmed = excerpt
    .trim()
    .replace(/^(?:\.{3}|\u2026)\s*/, "")
    .replace(/\s*(?:\.{3}|\u2026)$/, "")
    .trim();
  return normalizeWithOffsetMap(trimmed).norm;
}

interface WordSpan {
  word: string;
  start: number;
  end: number;
  isDistinctive: boolean;
}

function extractWordSpans(normText: string): WordSpan[] {
  const spans: WordSpan[] = [];
  const regex = /[a-z0-9]+(?:[._-][a-z0-9]+)*/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(normText)) !== null) {
    const word = match[0];
    const hasDigit = /\d/.test(word);
    const isDistinctive =
      (word.length >= 3 && !HIGHLIGHT_STOPWORDS.has(word)) || (hasDigit && word.length >= 2);
    spans.push({
      word,
      start: match.index,
      end: match.index + word.length,
      isDistinctive,
    });
  }
  return spans;
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const [start, end] = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function findAllOccurrences(haystack: string, needle: string): Array<[number, number]> {
  const matches: Array<[number, number]> = [];
  if (!needle) return matches;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    // Enforce word boundaries when needle starts or ends with an alphanumeric character
    // so short phrases cannot match mid-word (e.g. "rate plan" inside "strategy planning").
    const leftChar = idx > 0 ? haystack[idx - 1]! : " ";
    const rightChar = idx + needle.length < haystack.length ? haystack[idx + needle.length]! : " ";
    const leftOk = !/[a-z0-9]/.test(needle[0]!) || !/[a-z0-9]/.test(leftChar);
    const rightOk = !/[a-z0-9]/.test(needle[needle.length - 1]!) || !/[a-z0-9]/.test(rightChar);
    if (leftOk && rightOk) {
      matches.push([idx, idx + needle.length]);
    }
    from = idx + Math.max(1, needle.length);
  }
  return matches;
}

/**
 * Finds exact contiguous ranges in `normHaystack` matching `normExcerpt`.
 * Tier 1: full normalized excerpt match.
 * Tier 2: clause/sentence or 4-word contiguous n-gram phrase match.
 * Tier 3: dense local cluster of distinctive excerpt words in contiguous order/proximity.
 * Never falls back to isolated single-word highlighting across unrelated passages.
 */
function findPreciseNormRanges(normHaystack: string, normExcerpt: string): Array<[number, number]> {
  if (!normHaystack || normExcerpt.length < 4) return [];

  // Tier 1: Full normalized excerpt match
  const fullHits = findAllOccurrences(normHaystack, normExcerpt);
  if (fullHits.length > 0) {
    return fullHits;
  }

  // Tier 2: Clause / sentence matches (useful when chunk excerpt overlaps headers or page breaks)
  const clauses = normExcerpt
    .split(/(?:[.!?;|]|\s+-\s+|\s+\u2014\s+)/)
    .map((c) => c.trim())
    .filter((c) => {
      if (c.length < 12) return false;
      const words = extractWordSpans(c);
      return (
        words.filter((w) => w.isDistinctive).length >= 2 || (words.length >= 2 && /\d/.test(c))
      );
    })
    .sort((a, b) => b.length - a.length);

  const clauseHits: Array<[number, number]> = [];
  for (const clause of clauses) {
    const hits = findAllOccurrences(normHaystack, clause);
    for (const h of hits) {
      clauseHits.push(h);
    }
  }
  if (clauseHits.length > 0) {
    return mergeRanges(clauseHits);
  }

  // Tier 2b: Contiguous 4-word (or 3-word for short excerpts) sliding phrase anchors
  const excerptWords = extractWordSpans(normExcerpt);
  const phraseSize = excerptWords.length >= 4 ? 4 : excerptWords.length === 3 ? 3 : 0;
  if (phraseSize >= 3) {
    const ngramHits: Array<[number, number]> = [];
    for (let i = 0; i <= excerptWords.length - phraseSize; i++) {
      const slice = excerptWords.slice(i, i + phraseSize);
      if (slice.filter((w) => w.isDistinctive).length < 2) continue;
      const phrase = normExcerpt.slice(slice[0]!.start, slice[slice.length - 1]!.end);
      if (phrase.length < 12) continue;
      for (const hit of findAllOccurrences(normHaystack, phrase)) {
        ngramHits.push(hit);
      }
    }
    if (ngramHits.length > 0) {
      return mergeRanges(ngramHits);
    }
  }

  // Tier 3: Dense contiguous cluster of distinctive excerpt words in exact passage proximity
  const distinctiveTarget = [
    ...new Set(excerptWords.filter((w) => w.isDistinctive).map((w) => w.word)),
  ];
  if (distinctiveTarget.length < 2) {
    return [];
  }

  const requiredHits =
    distinctiveTarget.length >= 4
      ? Math.max(3, Math.ceil(distinctiveTarget.length * 0.6))
      : distinctiveTarget.length;
  const targetSet = new Set(distinctiveTarget);
  const hayWords = extractWordSpans(normHaystack);
  const maxSpanChars = Math.max(120, Math.min(480, Math.round(normExcerpt.length * 1.35)));
  const maxWordGap = 14;

  let bestRange: [number, number] | null = null;
  let bestUniqueCount = 0;
  let bestSpanLength = Number.POSITIVE_INFINITY;

  for (let i = 0; i < hayWords.length; i++) {
    const first = hayWords[i]!;
    if (!targetSet.has(first.word)) continue;

    const seen = new Set<string>([first.word]);
    let lastMatchIdx = i;

    for (let j = i + 1; j < hayWords.length; j++) {
      const cur = hayWords[j]!;
      if (cur.end - first.start > maxSpanChars) break;
      if (j - lastMatchIdx > maxWordGap) break;
      if (targetSet.has(cur.word)) {
        seen.add(cur.word);
        lastMatchIdx = j;
      }
    }

    if (seen.size >= requiredHits) {
      const candidateEnd = hayWords[lastMatchIdx]!.end;
      const spanLen = candidateEnd - first.start;
      if (
        seen.size > bestUniqueCount ||
        (seen.size === bestUniqueCount && spanLen < bestSpanLength)
      ) {
        bestUniqueCount = seen.size;
        bestSpanLength = spanLen;
        bestRange = [first.start, candidateEnd];
      }
    }
  }

  return bestRange ? [bestRange] : [];
}

/**
 * Splits plain text into safe non-HTML segments matching strictly the cited excerpt
 * or its contiguous verified passage without loose single-word highlighting.
 */
export function splitTextByHighlight(text: string, excerpt?: string | null): HighlightSegment[] {
  if (!text) return [];
  const normExcerpt = normalizeExcerptString(excerpt);
  if (normExcerpt.length < 4) {
    return [{ text, highlighted: false }];
  }

  const { norm, origStartAt, origEndAt } = normalizeWithOffsetMap(text);
  if (!norm || origStartAt.length === 0) {
    return [{ text, highlighted: false }];
  }

  const normRanges = findPreciseNormRanges(norm, normExcerpt);
  if (normRanges.length === 0) {
    return [{ text, highlighted: false }];
  }

  const origRanges = mergeRanges(
    normRanges.map(([ns, ne]) => {
      const start = origStartAt[Math.min(ns, origStartAt.length - 1)]!;
      const end = origEndAt[Math.min(Math.max(ns, ne - 1), origEndAt.length - 1)]!;
      return [start, end] as [number, number];
    })
  );

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of origRanges) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), highlighted: false });
    }
    if (end > start) {
      segments.push({ text: text.slice(start, end), highlighted: true });
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlighted: false });
  }
  return segments;
}

export function doesTextMatchHighlight(text: string, excerpt?: string | null): boolean {
  if (!text || !excerpt) return false;
  return splitTextByHighlight(text, excerpt).some((seg) => seg.highlighted);
}

interface PdfStreamSegment {
  itemIndex: number;
  normStart: number;
  normEnd: number;
  normLen: number;
}

/**
 * Computes normalized PDF overlay rectangles strictly along matching contiguous citation spans.
 * Returns [] cleanly if the page is scanned (no items) or no reliable contiguous passage matches.
 */
export function computePdfHighlightRects(
  items: readonly PositionedPdfTextItem[],
  viewportWidth: number,
  viewportHeight: number,
  convertToViewportPoint: (x: number, y: number) => [number, number],
  excerpt?: string | null
): PdfHighlightRectPct[] {
  const normExcerpt = normalizeExcerptString(excerpt);
  if (!normExcerpt || items.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return [];
  }

  // Build normalized stream across items while tracking exact character ranges per PDF item
  let normStream = "";
  const itemSegments: PdfStreamSegment[] = [];

  for (let idx = 0; idx < items.length; idx++) {
    const rawStr = items[idx]!.str;
    const mapped = normalizeWithOffsetMap(rawStr);
    if (!mapped.norm) continue;

    if (normStream.length > 0 && !normStream.endsWith(" ")) {
      normStream += " ";
    }
    const normStart = normStream.length;
    normStream += mapped.norm;
    const normEnd = normStream.length;

    itemSegments.push({
      itemIndex: idx,
      normStart,
      normEnd,
      normLen: mapped.norm.length,
    });
  }

  if (!normStream || itemSegments.length === 0) {
    return [];
  }

  const matchedRanges = findPreciseNormRanges(normStream, normExcerpt);
  if (matchedRanges.length === 0) {
    return [];
  }

  const matchedRects: PdfHighlightRectPct[] = [];

  for (const seg of itemSegments) {
    for (const [mStart, mEnd] of matchedRanges) {
      const overlapStart = Math.max(seg.normStart, mStart);
      const overlapEnd = Math.min(seg.normEnd, mEnd);
      if (overlapEnd <= overlapStart) continue;

      const item = items[seg.itemIndex]!;
      const x = item.transform[4] ?? 0;
      const y = item.transform[5] ?? 0;
      const fontHeight = Math.max(8, item.height || Math.abs(item.transform[3] ?? 11));
      const fullWidth = Math.max(8, item.width);

      // Trim horizontal box proportionally when only part of a wide LTR line item matched
      const isAxisAligned =
        Math.abs(item.transform[1] ?? 0) < 0.01 && Math.abs(item.transform[2] ?? 0) < 0.01;
      const startRatio =
        isAxisAligned && seg.normLen > 0 ? (overlapStart - seg.normStart) / seg.normLen : 0;
      const endRatio =
        isAxisAligned && seg.normLen > 0 ? (overlapEnd - seg.normStart) / seg.normLen : 1;

      const subX = x + fullWidth * startRatio;
      const subWidth = Math.max(6, fullWidth * Math.max(0.05, endRatio - startRatio));

      const [leftPx, bottomPx] = convertToViewportPoint(subX, y);
      const [rightPx, topPx] = convertToViewportPoint(subX + subWidth, y + fontHeight);

      const xMin = Math.max(0, Math.min(leftPx, rightPx) - 2);
      const xMax = Math.min(viewportWidth, Math.max(leftPx, rightPx) + 2);
      const yMin = Math.max(0, Math.min(topPx, bottomPx) - 2);
      const yMax = Math.min(viewportHeight, Math.max(topPx, bottomPx) + 2);

      if (xMax > xMin && yMax > yMin) {
        matchedRects.push({
          leftPct: (xMin / viewportWidth) * 100,
          topPct: (yMin / viewportHeight) * 100,
          widthPct: ((xMax - xMin) / viewportWidth) * 100,
          heightPct: ((yMax - yMin) / viewportHeight) * 100,
        });
      }
    }
  }

  // Merge adjacent rects on the same visual line so contiguous multi-span phrases look clean
  const sorted = [...matchedRects].sort((a, b) => a.topPct - b.topPct || a.leftPct - b.leftPct);
  const mergedRects: PdfHighlightRectPct[] = [];
  for (const rect of sorted) {
    const prev = mergedRects[mergedRects.length - 1];
    if (
      prev &&
      Math.abs(prev.topPct - rect.topPct) < 0.8 &&
      Math.abs(prev.heightPct - rect.heightPct) < 1.0 &&
      rect.leftPct <= prev.leftPct + prev.widthPct + 1.5
    ) {
      const newRight = Math.max(prev.leftPct + prev.widthPct, rect.leftPct + rect.widthPct);
      const newTop = Math.min(prev.topPct, rect.topPct);
      const newBottom = Math.max(prev.topPct + prev.heightPct, rect.topPct + rect.heightPct);
      prev.leftPct = Math.min(prev.leftPct, rect.leftPct);
      prev.topPct = newTop;
      prev.widthPct = newRight - prev.leftPct;
      prev.heightPct = newBottom - newTop;
    } else {
      mergedRects.push({ ...rect });
    }
  }

  return mergedRects;
}

/**
 * Deterministic single-line syntax tokenizer rendered with safe React text nodes.
 */
export function tokenizeCodeLine(line: string): CodeToken[] {
  if (!line) return [{ text: " ", kind: "plain" }];

  const tokens: CodeToken[] = [];
  const regex =
    /(\/\/.*$|#.*$|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`(?:\\.|[^`])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  let lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: line.slice(lastIndex, match.index), kind: "plain" });
    }
    const word = match[0];
    let kind: CodeToken["kind"] = "plain";
    if (word.startsWith("//") || word.startsWith("#")) {
      kind = "comment";
    } else if (word.startsWith('"') || word.startsWith("'") || word.startsWith("`")) {
      kind = "string";
    } else if (/^\d/.test(word)) {
      kind = "number";
    } else if (CODE_KEYWORDS.has(word) || CODE_KEYWORDS.has(word.toUpperCase())) {
      kind = "keyword";
    }
    tokens.push({ text: word, kind });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ text: line.slice(lastIndex), kind: "plain" });
  }
  return tokens;
}
