import JSZip from "jszip";

export interface DocxTextRun {
  kind: "text" | "image";
  text?: string;
  imageUrl?: string;
  imageAlt?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  href?: string;
  color?: string;
}

export type DocxBlock =
  | {
      kind: "heading";
      level: 1 | 2 | 3 | 4;
      align?: "left" | "center" | "right" | "justify";
      runs: DocxTextRun[];
    }
  | {
      kind: "paragraph";
      isListItem: boolean;
      align?: "left" | "center" | "right" | "justify";
      runs: DocxTextRun[];
    }
  | {
      kind: "table";
      rows: Array<Array<{ runs: DocxTextRun[]; isHeader: boolean }>>;
    };

export interface ParsedDocxDocument {
  blocks: DocxBlock[];
  revokeUrls: () => void;
}

function getElementsByLocalName(parent: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children.item(i);
    if (child && (child.localName === localName || child.nodeName.endsWith(`:${localName}`))) {
      out.push(child);
    }
  }
  return out;
}

function findFirstChild(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children.item(i);
    if (child && (child.localName === localName || child.nodeName.endsWith(`:${localName}`))) {
      return child;
    }
  }
  return null;
}

function getAttrValue(el: Element | null, attrSuffix: string): string | undefined {
  if (!el) return undefined;
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes.item(i);
    if (
      attr &&
      (attr.localName === attrSuffix ||
        attr.name === attrSuffix ||
        attr.name.endsWith(`:${attrSuffix}`))
    ) {
      return attr.value;
    }
  }
  return undefined;
}

function isSafeHttpUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

function inferImageMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "application/octet-stream";
}

function parseAlign(el: Element | null): "left" | "center" | "right" | "justify" | undefined {
  const val = getAttrValue(el, "val")?.toLowerCase();
  if (val === "center" || val === "right" || val === "left" || val === "both") {
    return val === "both" ? "justify" : val;
  }
  return undefined;
}

function parseRunsFromContainer(
  container: Element,
  relTargets: Map<string, string>,
  imageUrls: Map<string, string>,
  inheritedHref?: string
): DocxTextRun[] {
  const runs: DocxTextRun[] = [];

  for (let i = 0; i < container.children.length; i++) {
    const child = container.children.item(i);
    if (!child) continue;
    const local = child.localName || child.nodeName.split(":").pop() || "";

    if (local === "hyperlink") {
      const rId = getAttrValue(child, "id");
      const href = rId ? isSafeHttpUrl(relTargets.get(rId)) : undefined;
      runs.push(...parseRunsFromContainer(child, relTargets, imageUrls, href));
      continue;
    }

    if (local !== "r") continue;

    const rPr = findFirstChild(child, "rPr");
    const bEl = rPr ? findFirstChild(rPr, "b") : null;
    const iEl = rPr ? findFirstChild(rPr, "i") : null;
    const uEl = rPr ? findFirstChild(rPr, "u") : null;
    const strikeEl = rPr ? findFirstChild(rPr, "strike") : null;
    const colorEl = rPr ? findFirstChild(rPr, "color") : null;

    const bold = Boolean(
      bEl && getAttrValue(bEl, "val") !== "0" && getAttrValue(bEl, "val") !== "false"
    );
    const italic = Boolean(
      iEl && getAttrValue(iEl, "val") !== "0" && getAttrValue(iEl, "val") !== "false"
    );
    const underline = Boolean(uEl && getAttrValue(uEl, "val") !== "none");
    const strike = Boolean(
      strikeEl && getAttrValue(strikeEl, "val") !== "0" && getAttrValue(strikeEl, "val") !== "false"
    );
    const rawColor = getAttrValue(colorEl, "val");
    const color =
      rawColor && /^[0-9a-fA-F]{6}$/.test(rawColor) && rawColor.toLowerCase() !== "auto"
        ? `#${rawColor}`
        : undefined;

    for (let j = 0; j < child.children.length; j++) {
      const part = child.children.item(j);
      if (!part) continue;
      const partLocal = part.localName || part.nodeName.split(":").pop() || "";
      if (partLocal === "t" || partLocal === "delText") {
        const text = part.textContent ?? "";
        if (text.length > 0) {
          runs.push({
            kind: "text",
            text,
            bold,
            italic,
            underline,
            strike,
            href: inheritedHref,
            color,
          });
        }
      } else if (partLocal === "tab") {
        runs.push({ kind: "text", text: "    " });
      } else if (partLocal === "br" || partLocal === "cr") {
        runs.push({ kind: "text", text: "\n" });
      } else if (partLocal === "drawing" || partLocal === "pict") {
        const blips = part.getElementsByTagName("*");
        for (let b = 0; b < blips.length; b++) {
          const node = blips.item(b);
          if (!node) continue;
          const bLocal = node.localName || node.nodeName.split(":").pop() || "";
          if (bLocal === "blip" || bLocal === "imagedata") {
            const relId = getAttrValue(node, "embed") ?? getAttrValue(node, "id");
            if (relId) {
              const target = relTargets.get(relId);
              const normalizedTarget = target?.replace(/^\/+/, "").replace(/^word\//, "");
              const url =
                (normalizedTarget ? imageUrls.get(`word/${normalizedTarget}`) : undefined) ??
                (target ? imageUrls.get(target) : undefined);
              if (url) {
                runs.push({
                  kind: "image",
                  imageUrl: url,
                  imageAlt: normalizedTarget ?? "Embedded document image",
                });
              }
            }
          }
        }
      }
    }
  }

  return runs;
}

export async function parseDocxToDocumentBlocks(bytes: Uint8Array): Promise<ParsedDocxDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const documentEntry = zip.file("word/document.xml");
  if (!documentEntry) {
    throw new Error("Missing word/document.xml in DOCX archive.");
  }

  const createdUrls: string[] = [];
  const revokeUrls = () => {
    for (const url of createdUrls) {
      URL.revokeObjectURL(url);
    }
  };

  const relTargets = new Map<string, string>();
  const relsEntry = zip.file("word/_rels/document.xml.rels");
  if (relsEntry) {
    const relsXml = await relsEntry.async("string");
    const relsDoc = new DOMParser().parseFromString(relsXml, "application/xml");
    const relNodes = relsDoc.getElementsByTagName("Relationship");
    for (let i = 0; i < relNodes.length; i++) {
      const node = relNodes.item(i);
      const id = node?.getAttribute("Id");
      const target = node?.getAttribute("Target");
      if (id && target) {
        relTargets.set(id, target);
      }
    }
  }

  const imageUrls = new Map<string, string>();
  const mediaEntries = zip.file(/^word\/media\/.+\.(png|jpe?g|webp|gif)$/i);
  for (const media of mediaEntries.slice(0, 40)) {
    const buf = await media.async("uint8array");
    const arrayCopy = new Uint8Array(buf.byteLength);
    arrayCopy.set(buf);
    const url = URL.createObjectURL(new Blob([arrayCopy], { type: inferImageMime(media.name) }));
    createdUrls.push(url);
    imageUrls.set(media.name, url);
  }

  const docXml = await documentEntry.async("string");
  const xmlDoc = new DOMParser().parseFromString(docXml, "application/xml");
  const root = xmlDoc.documentElement;
  const body = findFirstChild(root, "body");
  if (!body) {
    return { blocks: [], revokeUrls };
  }

  const blocks: DocxBlock[] = [];
  for (let i = 0; i < body.children.length; i++) {
    const child = body.children.item(i);
    if (!child) continue;
    const local = child.localName || child.nodeName.split(":").pop() || "";

    if (local === "p") {
      const pPr = findFirstChild(child, "pPr");
      const pStyle = pPr ? findFirstChild(pPr, "pStyle") : null;
      const jc = pPr ? findFirstChild(pPr, "jc") : null;
      const numPr = pPr ? findFirstChild(pPr, "numPr") : null;
      const styleVal = getAttrValue(pStyle, "val") ?? "";
      const align = parseAlign(jc);
      const runs = parseRunsFromContainer(child, relTargets, imageUrls);
      const hasContent = runs.some(
        (r) => r.kind === "image" || (r.text !== undefined && r.text.trim().length > 0)
      );
      if (!hasContent) continue;

      if (/^Title$/i.test(styleVal) || /^Heading1$/i.test(styleVal)) {
        blocks.push({ kind: "heading", level: 1, align, runs });
      } else if (/^Subtitle$/i.test(styleVal) || /^Heading2$/i.test(styleVal)) {
        blocks.push({ kind: "heading", level: 2, align, runs });
      } else if (/^Heading3$/i.test(styleVal)) {
        blocks.push({ kind: "heading", level: 3, align, runs });
      } else if (/^Heading\d+$/i.test(styleVal)) {
        blocks.push({ kind: "heading", level: 4, align, runs });
      } else {
        blocks.push({ kind: "paragraph", isListItem: Boolean(numPr), align, runs });
      }
    } else if (local === "tbl") {
      const trNodes = getElementsByLocalName(child, "tr");
      const rows: Array<Array<{ runs: DocxTextRun[]; isHeader: boolean }>> = [];
      trNodes.forEach((tr, rowIdx) => {
        const tcNodes = getElementsByLocalName(tr, "tc");
        const cells = tcNodes.map((tc) => {
          const pNodes = getElementsByLocalName(tc, "p");
          const cellRuns: DocxTextRun[] = [];
          pNodes.forEach((p, pIdx) => {
            if (pIdx > 0 && cellRuns.length > 0) {
              cellRuns.push({ kind: "text", text: "\n" });
            }
            cellRuns.push(...parseRunsFromContainer(p, relTargets, imageUrls));
          });
          return { runs: cellRuns, isHeader: rowIdx === 0 };
        });
        if (cells.length > 0) {
          rows.push(cells);
        }
      });
      if (rows.length > 0) {
        blocks.push({ kind: "table", rows });
      }
    }
  }

  return { blocks, revokeUrls };
}
