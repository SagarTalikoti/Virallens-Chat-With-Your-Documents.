# PDF Extraction & Scanned Detection Guide

## Pre-Extraction Validation

1. Confirm magic bytes start with `%PDF-` (within the first 1024 bytes, typically offset 0).
2. Check byte size against configured limit before loading into PDF parser.
3. Catch password-protected / corrupted PDF errors from the parser and transition `document_versions.status = 'failed'` with a clear user-safe message (`"Password-protected PDFs are not supported."` / `"Corrupted or unreadable PDF."`).

## Page-Level Text & Table Extraction

- With `pdfjs-dist` (`getTextContent()`), group `TextItem`s by rounded `y` coordinate (within a small tolerance like `2-3pt`) from top to bottom, then sort by `x` left to right.
- Detect wide horizontal gaps between `x` spans on the same line to separate table columns cleanly (` | ` or tab) instead of gluing adjacent numbers together (`1200450` vs `1200 | 450`).
- Record `pageNumber` (1-indexed) on every extracted page object immediately; never discard it before chunking.

## Scanned / Image-Only PDF Detection Heuristic

After extracting all pages:
- Compute `totalNonWhitespaceChars` and `pagesWithText` (pages having `>= 30` non-whitespace characters).
- If `pageCount > 0` and (`totalNonWhitespaceChars < 50` OR `pagesWithText / pageCount < 0.2` with low average chars/page):
  - Treat as scanned/image-only PDF.
  - Do **not** index garbage OCR artifacts or empty chunks.
  - Set `status = 'failed'` and `error_message = 'No searchable text layer found (scanned PDF). Please upload a text-based PDF.'` (unless an OCR pipeline is explicitly enabled).

## Ingestion Lifecycle & Provenance Contract

```text
pending -> processing -> ready     (only after all chunks + embeddings are committed)
                      \-> failed   (with sanitized error_message; zero partial chunks committed)
```

Every `document_chunks` row inserted must originate from a validated page record carrying `{ documentId, versionId, userId, pageNumber, chunkIndex, content }`.
