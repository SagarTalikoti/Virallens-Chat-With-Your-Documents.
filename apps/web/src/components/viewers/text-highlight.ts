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

function normalizeAlphaNumWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).slice(0, 24);
}

/**
 * Splits plain text into safe non-HTML segments matching either the exact excerpt
 * or key distinctive terms without dangerouslySetInnerHTML.
 */
export function splitTextByHighlight(text: string, excerpt?: string | null): HighlightSegment[] {
  if (!text) return [];
  const cleanNeedle = (excerpt ?? "").replace(/\.{3}$/, "").trim();
  if (cleanNeedle.length < 4) {
    return [{ text, highlighted: false }];
  }

  // Try direct case-insensitive substring first (anchored cleanly)
  const sample = cleanNeedle.slice(0, 90);
  const directIdx = text.toLowerCase().indexOf(sample.toLowerCase());
  if (directIdx >= 0) {
    const matchEnd = Math.min(text.length, directIdx + Math.min(cleanNeedle.length, text.length));
    const result: HighlightSegment[] = [];
    if (directIdx > 0) result.push({ text: text.slice(0, directIdx), highlighted: false });
    result.push({ text: text.slice(directIdx, matchEnd), highlighted: true });
    if (matchEnd < text.length) result.push({ text: text.slice(matchEnd), highlighted: false });
    return result;
  }

  // Fallback: highlight key multi-character tokens from the excerpt inside matching passage
  const tokens = [...new Set(normalizeAlphaNumWords(cleanNeedle))].filter((w) => w.length >= 4);
  if (tokens.length === 0) {
    return [{ text, highlighted: false }];
  }

  const escaped = tokens.slice(0, 8).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  const tokenSet = new Set(tokens.map((t) => t.toLowerCase()));

  return parts
    .filter((p) => p.length > 0)
    .map((part) => ({
      text: part,
      highlighted: tokenSet.has(part.toLowerCase()),
    }));
}

/**
 * Computes percentage overlay rectangles for PDF text items matching an excerpt.
 * Returns [] cleanly if the page is scanned (no items) or no reliable match exists.
 */
export function computePdfHighlightRects(
  items: readonly PositionedPdfTextItem[],
  viewportWidth: number,
  viewportHeight: number,
  convertToViewportPoint: (x: number, y: number) => [number, number],
  excerpt?: string | null
): PdfHighlightRectPct[] {
  if (!excerpt || items.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return [];
  }

  const terms = [...new Set(normalizeAlphaNumWords(excerpt.replace(/\.{3}$/, "")))].filter(
    (w) => w.length >= 4
  );
  if (terms.length === 0) return [];

  const matchedRects: PdfHighlightRectPct[] = [];
  for (const item of items) {
    const strLower = item.str.toLowerCase().trim();
    if (!strLower) continue;

    const hits = terms.filter((t) => strLower.includes(t)).length;
    if (hits === 0) continue;

    const x = item.transform[4] ?? 0;
    const y = item.transform[5] ?? 0;
    const fontHeight = Math.max(8, item.height || Math.abs(item.transform[3] ?? 11));
    const width = Math.max(8, item.width);

    const [leftPx, bottomPx] = convertToViewportPoint(x, y);
    const [rightPx, topPx] = convertToViewportPoint(x + width, y + fontHeight);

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

  return matchedRects;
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
