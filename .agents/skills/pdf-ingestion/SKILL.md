---
name: pdf-ingestion
description: >-
  Ingest, validate, and extract page-numbered text and tables from PDF documents
  for ViralLens, including large-file handling, scanned-document detection, and
  provenance tracking into chunking and embeddings. Activate when building or
  debugging PDF upload processing, parsers, background ingestion workers, or
  document status transitions.
---

# PDF Ingestion & Provenance

Extract accurate, page-attributed text and tables from real-world PDFs while rejecting invalid or unreadable files cleanly and safely.

## When to Activate

- Implementing or modifying PDF upload parsing, text/table extraction, or background ingestion jobs.
- Handling large PDFs, multi-column layouts, tables, or scanned/image-only PDF detection.
- Updating `document_versions` status lifecycle (`pending` -> `processing` -> `ready` | `failed`).

## Before Editing: Inspect First

1. Read existing upload routes, storage helpers, PDF parser wrappers, worker/queue code, and chunker interfaces before modifying ingestion logic.
2. Check configured limits (`MAX_FILE_SIZE_MB`, `MAX_PDF_PAGES`, worker timeouts) and installed PDF libraries (`pdfjs-dist`, `pdf-parse`, etc.) in `package.json`.

## Project Standards & Checklist

- [ ] **File & magic-byte validation**: Verify `Content-Type` AND `%PDF-` magic header bytes, enforce max file size and max page count before full extraction.
- [ ] **Memory-safe large PDF handling**: Stream uploads to private storage/temp file rather than buffering unbounded uploads in request memory; process pages sequentially or in bounded batches and clean up temp files in `finally`.
- [ ] **Exact 1-based page numbers**: Extract text page-by-page (`pageNumber: 1..N`) and preserve `pageNumber` through normalization, chunking, and `document_chunks` insertion.
- [ ] **Careful text & table normalization**: Reconstruct reading order cleanly (normalize whitespace/hyphenated line breaks without collapsing tabular row structure; convert extracted tables into readable Markdown or row-aligned text).
- [ ] **Scanned-PDF detection**: Measure extracted characters and printable-text ratio per page. If a document has pages with near-zero extractable text (e.g., `< 30` non-whitespace chars/page across the document), explicitly mark it `failed` with an actionable `"Scanned or image-only PDF detected; OCR is required"` message (or route to configured OCR if implemented)—never silently mark an empty document `ready`.
- [ ] **Strict TypeScript & provenance**: Validate extracted page records with TypeScript interfaces/Zod and wrap chunk+embedding persistence in a transaction before setting `status = 'ready'`.

See [PDF Extraction & Scanned Detection Guide](./references/pdf-extraction-guide.md) for extraction heuristics, table reconstruction tips, and lifecycle rules.

## Step-by-Step Implementation Workflow

1. **Inspect existing ingestion flow**: Trace upload -> storage -> job trigger -> PDF parser -> chunker -> DB write.
2. **Enforce input guards**: Validate magic bytes, size, page cap, and encrypted/password-protected PDF handling.
3. **Implement page-aware extraction**:
   - Extract per-page text items with coordinates (`x, y`) when using `pdfjs-dist` to preserve line breaks and table rows.
   - Run scanned-document check and fail gracefully with clear error metadata if non-searchable.
4. **Propagate provenance & state**:
   - Pass `{ documentId, versionId, userId, pages: [{ pageNumber, text }] }` into chunking and embedding.
   - Persist chunks atomically; on error, record sanitized `error_message` and `status = 'failed'`.
5. **Verify**:
   - Run ingestion tests against real fixture PDFs: multi-page text PDF, PDF with tables, large PDF, corrupted/non-PDF file, and scanned image-only PDF.

## Common Mistakes to Avoid

- **Concatenating the whole PDF into one string**: Destroys `page_number` provenance and breaks accurate page citations.
- **Marking scanned PDFs as `ready` with 0 chunks**: Leaves users wondering why every Q&A returns "insufficient evidence".
- **Unbounded `Promise.all` over 500 pages**: Exhausts memory or embedding API rate limits; use bounded concurrency and batched embedding calls.
- **Trusting `file.originalname` extension**: Always verify `%PDF-` magic bytes and sanitize filenames before logging or display.

## Official Documentation

- [Mozilla PDF.js (`pdfjs-dist`) Documentation](https://mozilla.github.io/pdf.js/)
- [Node.js Streams & File System Promises](https://nodejs.org/api/fs.html)
