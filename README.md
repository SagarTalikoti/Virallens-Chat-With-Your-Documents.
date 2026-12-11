# ViralLens — Chat With Your Documents

Grounded document intelligence platform built with Next.js App Router, Express + TypeScript, PostgreSQL (`pgvector`), and S3-compatible private object storage.

> **Current Implementation Status**: Stages 2–13 are implemented (Clerk authentication, multi-format upload/storage, extraction + PDF raster OCR, chunking + pgvector indexing, hybrid RAG + prompt-injection protection, DB-verified citations + multi-format viewer, atomic replacement/deletion, full frontend shell, QA/security audit, and Vercel/Render/Docker deployment configurations).

---

## Citation Verification & Evidence Viewer (Stage 9)

ViralLens binds every inline `[1]` citation to a server-verified record in PostgreSQL and navigates directly to the originating document version and source location inside the Next.js workspace (`/workspace`).

### Server-Side Citation Verification & Safety Endpoints

- `GET /api/citations/:id` — validates `citation.user_id = $authUserId`, verifies the full relational chain (`citations` -> `messages` -> `conversations` -> `document_chunks` -> `document_versions` -> `documents`), never silently rewrites historical citations to newer versions, and explicitly reports `isActiveVersion`, `isDeletedDocument`, and `versionStatusNote`.
- `GET /api/messages/:messageId/citations` — returns owner-verified citations in ascending order for any conversation turn.
- `POST /api/citations/verify` — checks chunk existence, user ownership, optional `documentId`/`versionId` consistency, active-version status (`requireActiveVersion`), and non-deleted status, rejecting fabricated or cross-tenant IDs.
- `GET /api/documents/:id/preview?versionId=...` — returns structured extracted units, version active status badges, and safe preview metadata for the requested version (`404` for deleted or unauthorized documents).
- `GET /api/documents/:id/content?versionId=...` — streams private binary files inline **only** for safe viewer formats (`pdf`, `png`, `jpeg`, `webp`, `tiff`) with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, and `Cache-Control: private, no-store`. Rejects raw inline HTML/script streaming (`415 UNSUPPORTED_INLINE_PREVIEW`), forcing sanitized structured rendering in `/preview`.

### Multi-Format Viewer Capabilities & Limitations

| Format Group                                | Viewer Behavior & Source Navigation                                                   | Highlighting / Security Notes                                                                   |
| :------------------------------------------ | :------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------- |
| **PDF**                                     | Canvas page renderer (`pdfjs-dist` with local `/pdf.worker.min.mjs`), page +/- & zoom | Real coordinate overlay boxes when text items match; honest scanned-PDF fallback note otherwise |
| **XLSX / CSV / ODS**                        | Sheet selector tabs + header-sticky spreadsheet grid                                  | Navigates to `sheetName` and highlights exact cited `rowStart..rowEnd` range                    |
| **PPTX / ODP**                              | Slide deck viewer with prev/next slide controls                                       | Navigates to `slideNumber` and highlights matched text excerpt                                  |
| **PNG / JPEG / WEBP / TIFF**                | Authenticated inline image preview + extracted OCR text card                          | Highlights OCR excerpt with confidence readout (TIFF displays OCR card cleanly)                 |
| **Code (`js`, `ts`, `py`, etc.)**           | Deterministic React token syntax viewer with 1-based line numbers                     | Scrolls to and highlights exact `lineStart..lineEnd` range                                      |
| **DOCX/ODT/RTF/TXT/MD/HTML/XML/JSON/Email** | Structured React text, table, and email envelope panels                               | Zero `dangerouslySetInnerHTML`; active HTML/scripts are stripped and rendered safely            |

---

## Hybrid Retrieval & Grounded RAG (Stage 8)

ViralLens answers natural-language questions strictly from the authenticated user's active, ready document versions using hybrid dense + lexical PostgreSQL search, Reciprocal Rank Fusion (RRF), deterministic structural reranking, multi-signal evidence gating, untrusted-context isolation, and server-verified citations.

### Retrieval, RRF, Reranking & Evidence Selection

1. **Query Processing**: Whitespace/control characters are normalized without rewriting technical terms, numbers, or codes. `extractQueryAnchors()` extracts meaningful query terms and critical rare anchors (years, numeric figures, hyphenated SKUs/codes, acronyms) plus a sanitized `OR` `to_tsquery` expression for natural-language lexical recall alongside `websearch_to_tsquery`.
2. **Scoped Hybrid Search (`RetrievalRepository`)**: Every PostgreSQL query runs inside a `READ ONLY` transaction (`SET LOCAL hnsw.ef_search = 100`) and filters strictly by:
   `dc.user_id = $userId AND dv.is_active = true AND dv.processing_stage = 'ready' AND dv.embedding_status = 'succeeded' AND dc.embedding_status = 'completed' AND d.deleted_at IS NULL`.
   Passing unauthorized or deleted `documentIds` fails closed (`404 DOCUMENT_NOT_FOUND`).
3. **Reciprocal Rank Fusion (RRF) & Reranking**:
   $$\text{RRF}(c) = \frac{1}{k + r_{\text{vector}}(c)} + \frac{1}{k + r_{\text{lexical}}(c)} \quad (k = \text{RAG\_RRF\_K} = 60)$$
   Combined with `HeuristicLexicalReranker` (`RerankerProvider` abstraction) and intra-page overlapping-chunk deduplication.
4. **Multi-Signal Evidence Gate (`selectEvidence`)**:
   - Checks semantic cosine similarity (`RAG_MIN_VECTOR_SIMILARITY=0.28`), dual-branch agreement (`vectorRank` + `lexicalRank`), meaningful keyword coverage, and whether critical rare query anchors exist in retrieved chunks.
   - If evidence is weak, missing critical anchors, or only non-ready documents exist, `RagService` short-circuits **before** calling the LLM and returns `"I couldn't find enough information in the selected document to answer that reliably."` with concrete limitation reasons.

### Hosted LLM Providers & Prompt-Injection Defense

- **Supported Hosted LLM Providers (`AI_PROVIDER`)**: OpenAI (`gpt-4.1-mini` default), Google Gemini (`x-goog-api-key` header), and Anthropic (`x-api-key` header), all with `AbortSignal.timeout`, exponential backoff on `429`/`5xx`, API key redaction, and fail-closed `LLM_NOT_CONFIGURED` when keys are absent.
- **Defense-in-Depth Prompt Security (`rag-prompt.ts`)**:
  - Scans chunks for instruction overrides, role hijacks, secret exfiltration, tool execution, and XML delimiter spoofing (`promptInjectionSignalsDetected`).
  - Escapes `<` and `>` inside retrieved evidence before wrapping each passage inside `<evidence id="E1" ...>...</evidence>` within `<retrieved_sources>`.
  - Instructs the model to return structured JSON referencing short handles (`E1..En`) and validates citations server-side against PostgreSQL rows (`citations` composite FKs). Unknown/fabricated handles are dropped, and uncited factual answers are rejected and downgraded to `insufficientEvidence = true`.

### Stage 8 Endpoints & Configuration

- `POST /api/rag/retrieve` — authenticated hybrid retrieval + evidence gate diagnostics without calling the LLM.
- `POST /api/rag/ask` — authenticated, rate-limited grounded Q&A persisting `conversations`, `messages` (`evidence_status`, `insufficient_evidence`, `prompt_injection_detected`), and verified `citations`.
- `GET /api/conversations` & `GET /api/conversations/:id` — owner-scoped conversation history with hydrated verified citations (`404` across tenants).
- **Trade-offs**:
  - Keeping ranking/reranking inside PostgreSQL (`pgvector` HNSW + `tsvector` GIN) + deterministic TypeScript scoring eliminates extra vector/rerank sidecars and local ML inference, at the cost of lower semantic ceiling than cross-encoder hosted rerankers (easily swappable via `RerankerProvider`).
  - Pre-LLM rare-anchor gating prioritizes zero hallucination over permissive guessing when documents don't cover asked entities/years.

---

## Chunking, Hosted Embeddings & Vector Indexing (Stage 7)

The indexing pipeline (`DocumentChunkerService`, `OpenAiEmbeddingProvider` / `GeminiEmbeddingProvider`, `DocumentIndexingService`, and `IndexingRepository`) converts persisted Stage 6 `document_extracted_units` into structure-aware chunks with pgvector cosine-distance indexing (`vector(1536)` HNSW).

### Structure-Preserving Chunking Strategy

- **Configurable bounds**: `CHUNK_TARGET_TOKENS=450`, `CHUNK_MAX_TOKENS=600`, `CHUNK_OVERLAP_TOKENS=80` (with intra-boundary overlap only).
- **Format-aware boundaries**:
  - **PDF**: Never merges across page boundaries; preserves `page_number` and keeps Markdown tables intact or row-split with repeated headers.
  - **Presentations (`pptx`, `odp`)**: Never merges across `slideNumber` boundaries.
  - **Spreadsheets & Tables (`xlsx`, `csv`, `ods`, DOCX/HTML/PDF tables)**: Keeps complete tables intact within `CHUNK_MAX_TOKENS`, or splits by whole rows while repeating the table header row and updating exact `rowStart..rowEnd` provenance.
  - **Documents & Web Data (`docx`, `doc`, `odt`, `rtf`, `markdown`, `html`)**: Coalesces consecutive prose paragraphs sharing the exact same heading/section up to `CHUNK_TARGET_TOKENS` without crossing headings or tables.
  - **Source Code (`js`, `ts`, `py`, `go`, etc.)**: Splits along blank lines / complete lines while tracking exact `lineStart..lineEnd` and overlap lines.
- **Chunk metadata (`0008_chunking_and_embeddings.sql`)**: Every `document_chunks` row stores `id`, `user_id`, `document_id`, `version_id`, `chunk_index`, `page_number`, `section_title`, `content`, `content_hash` (SHA-256), `token_count`, `source_location`, `source_label`, `embedding_status` (`pending` | `completed` | `failed`), `embedding_provider`, `embedding_model`, `embedding_dimensions`, `tsv` (`tsvector`), and `embedding` (`vector(1536)`).

### Embedding Provider, Model & Dimensions

- **Default provider & model**: **OpenAI (`EMBEDDING_PROVIDER=openai`)**, model **`text-embedding-3-small`**, **`1536` dimensions** — matching PostgreSQL's `document_chunks.embedding vector(1536)` HNSW index (`vector_cosine_ops`) directly with strong cost/retrieval balance and native `dimensions` enforcement.
- **Alternative provider**: **Google Gemini (`EMBEDDING_PROVIDER=gemini`)** (e.g., `gemini-embedding-001` configured with `outputDimensionality: 1536`) using `x-goog-api-key` headers (never URL query parameters).
- **Resilience & Dimension Safety**:
  - Startup and indexing fail loudly if `EMBEDDING_DIMENSIONS` does not match PostgreSQL `document_chunks.embedding` (`EMBEDDING_SCHEMA_DIMENSION_MISMATCH`).
  - Rejects mismatched vector counts, wrong vector lengths, or non-finite values (`NaN`/`Infinity`).
  - Batched requests (`EMBEDDING_BATCH_SIZE=32`) with bounded timeouts (`EMBEDDING_TIMEOUT_MS=30000`) and exponential backoff + `Retry-After` handling on HTTP `429` / `5xx` (`EMBEDDING_MAX_RETRIES=3`), redacting API keys from error output.
  - Idempotent partial batch recovery: completed chunks (`embedding_status = 'completed'` with matching `content_hash`, `embedding_provider`, `embedding_model`, `embedding_dimensions`) are reused on retry, and incompatible models are never mixed within a version.
  - Missing hosted API keys fail explicitly (`EMBEDDING_NOT_CONFIGURED`) rather than generating placeholder vectors or falsely marking a version active.
- **Atomic Version Activation & Inspection**:
  - A document version transitions to `processing_stage = 'ready'`, `embedding_status = 'succeeded'`, and `is_active = true` only after 100% of its chunks are persisted and embedded. Failed replacement indexing preserves any prior active version untouched.
  - `GET /api/documents/:id/chunks` — returns chunk metadata, hashes, provenance (`sourceLocation`), and `embeddingStatus` strictly scoped to the authenticated owner (raw vectors are not exposed).

| Variable                | Purpose                                          | Default                  |
| :---------------------- | :----------------------------------------------- | :----------------------- |
| `EMBEDDING_PROVIDER`    | Hosted embedding provider (`openai` \| `gemini`) | `openai`                 |
| `EMBEDDING_MODEL`       | Hosted embedding model identifier                | `text-embedding-3-small` |
| `EMBEDDING_DIMENSIONS`  | Vector dimension matching pgvector schema        | `1536`                   |
| `OPENAI_API_KEY`        | Server-side OpenAI API key                       | Blank in `.env.example`  |
| `GEMINI_API_KEY`        | Server-side Gemini API key                       | Blank in `.env.example`  |
| `CHUNK_TARGET_TOKENS`   | Soft target chunk token size                     | `450`                    |
| `CHUNK_MAX_TOKENS`      | Hard maximum chunk token size                    | `600`                    |
| `CHUNK_OVERLAP_TOKENS`  | Intra-boundary chunk overlap tokens              | `80`                     |
| `EMBEDDING_BATCH_SIZE`  | Chunks embedded per API batch                    | `32`                     |
| `EMBEDDING_TIMEOUT_MS`  | Per-request hosted API timeout (ms)              | `30000`                  |
| `EMBEDDING_MAX_RETRIES` | Max retries on 429/5xx/network errors            | `3`                      |

---

## Multi-Format Extraction Pipeline & Worker (Stage 6)

The background worker (`pnpm dev:worker` / `pnpm --filter @virallens/api start:worker`) claims queued jobs from `processing_jobs` using `FOR UPDATE SKIP LOCKED`, streams files from private S3/RustFS object storage, runs format-specific extractors with source provenance, and persists structured units into `document_extracted_units`.

### Implemented & Tested Extraction Formats (32 Implemented, 2 Explicitly Unsupported)

| Category          | Implemented & Tested                                                   | Source Provenance                                                                       | Library / Mechanism                                                                                          |
| :---------------- | :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| **Documents**     | `pdf`, `docx`, `doc`, `txt`, `rtf`, `odt`                              | Page number (`pdf`), section & paragraph (`docx`/`doc`/`rtf`/`odt`), line range (`txt`) | `pdfjs-dist` (`isEvalSupported: false`), `yauzl` + `fast-xml-parser`, `word-extractor`, RTF decoder          |
| **Spreadsheets**  | `xlsx`, `csv`, `ods`                                                   | Sheet name & 1-based row range + structured `tables`                                    | `exceljs`, `csv-parse`, `yauzl` + `fast-xml-parser`                                                          |
| **Presentations** | `pptx`, `odp`                                                          | Numeric slide number & title + tables                                                   | `yauzl` + `fast-xml-parser`                                                                                  |
| **Web & Data**    | `html`/`htm`, `xml`, `json`, `markdown`/`md`                           | Section/path & structured `tables`                                                      | `cheerio` (strips `<script>`/`<iframe>`/`<svg>`), `fast-xml-parser` (`processEntities: false`), `JSON.parse` |
| **Email**         | `eml`, `msg`                                                           | Subject & section (`headers`, `body`, `attachment_metadata`)                            | `mailparser`, `@kenjiuno/msgreader`                                                                          |
| **Images (OCR)**  | `png`, `jpg`/`jpeg`, `tiff`, `webp`                                    | OCR text, image label & confidence                                                      | `tesseract.js` + local `@tesseract.js-data/eng`                                                              |
| **Source Code**   | `js`, `ts`, `jsx`, `tsx`, `py`, `go`, `java`, `c`, `cpp`, `sql`, `css` | `filePath`, `lineStart..lineEnd`, symbol hint                                           | Static line-numbered reader (never executed)                                                                 |

### Explicitly Unsupported Formats & Known Limitations

- **Unsupported legacy binary formats (`xls`, `ppt`)**: Upload validation identifies `xls` and `ppt` via OLE2 headers, and the worker explicitly marks them `extraction_status = 'unsupported'` (`processing_stage = 'failed'`) with guidance to convert to `.xlsx`, `.pptx`, or `.pdf`. No unreliable binary BIFF/PPT parser is faked.
- **Scanned / image-only PDFs**: Detected via low non-whitespace character density. When `OCR_ENABLED=true`, the background worker uses `createNodePdfPageRasterizer()` (`@napi-rs/canvas`) and `TesseractOcrProvider` (`tesseract.js`) to extract text per page; if OCR is disabled or yields insufficient text, scanned PDFs fail explicitly (`SCANNED_PDF_OCR_REQUIRED`) rather than being silently marked ready.
- **Extraction endpoints**:
  - `GET /api/documents/:id/units` — returns persisted `document_extracted_units` + structured `sourceLocation` scoped strictly to the authenticated owner.
  - `POST /api/documents/:id/retry` — re-queues a failed document version (`409` if a job is already active).

---

## Multi-Format Upload & Private Storage (Stage 5)

ViralLens validates, inspects, and stores multi-format uploads in private S3-compatible object storage (`Cloudflare R2` / local `MinIO`) while recording format, MIME, checksum, and extraction status in PostgreSQL (`0006_multiformat_metadata_and_locations.sql`).

### Upload & Storage Endpoints

- `POST /api/documents/upload` — authenticated, CSRF-checked, rate-limited multipart upload (`field: "file"`). Streams to temp disk, runs binary/archive/text content inspection, uploads to private S3/MinIO under `users/{userId}/documents/{documentId}/{versionId}.{ext}`, creates `documents`, `document_versions`, and `processing_jobs` (`pending`) atomically, and cleans up temp/orphaned files on failure.
- `GET /api/documents` — lists user-owned documents (`?search=`, `?category=`, `?stage=`).
- `GET /api/documents/:id` — returns document and version history scoped to authenticated owner (`404` otherwise).
- `GET /api/documents/:id/status` — returns processing stage & extraction status.
- `GET /api/documents/:id/download` — streams the file securely (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`) or returns a short-lived signed URL (`?mode=url`).

### Format Support Honesty

- **Upload, content validation & private storage implemented**: PDF, DOCX, DOC, TXT, RTF, ODT, XLSX, XLS, CSV, ODS, PPTX, PPT, ODP, HTML, HTM, XML, JSON, Markdown, EML, MSG, PNG, JPG, JPEG, TIFF, WEBP, JS, TS, JSX, TSX, PY, GO, JAVA, C, CPP, SQL, CSS.
- **Extraction & retrieval status**: Uploads start with `extraction_status = 'pending'` and are asynchronously extracted, OCR'd (when needed), chunked, embedded, and indexed into `pgvector` + PostgreSQL FTS by the background worker before becoming searchable.
- **Security protections**: Blocks executables (PE/ELF/Mach-O/shebang), SVG XSS, VBA macro-enabled office files (`vbaProject.bin`), ZIP Slip path traversal, archive/decompression bombs (entry count, uncompressed size, and compression ratio caps via `yauzl` header inspection), XXE `<!ENTITY` declarations, binary NUL bytes in text files, and mismatched extension-vs-content payloads.

---

## Authentication Architecture (Clerk)

ViralLens uses **Clerk** (`@clerk/nextjs` on Next.js App Router and `@clerk/express` on the Express API) for user registration, sign-in, session management, and profile administration:

- **Sign-In & Sign-Up Methods**: Prebuilt `<SignIn />` (`/sign-in`) and `<SignUp />` (`/sign-up`) components rendered inside `<ClerkProvider>` (providers such as Email/Password, Email OTP, Google, or GitHub are configured in the Clerk Dashboard). Legacy `/login` and `/register` routes redirect to `/sign-in` and `/sign-up`.
- **Frontend Route Protection**: `apps/web/src/middleware.ts` uses `clerkMiddleware()` + `createRouteMatcher` to protect `/dashboard`, `/documents`, `/workspace`, and `/settings`. Server Components verify sessions via `@clerk/nextjs/server` `auth()` and `getServerSessionUser()`.
- **Backend API Verification**: Express enforces `createRequireAuthMiddleware` (`@clerk/express` `verifyToken`) on every protected `/api/*` route (`GET /api/auth/me`, `DELETE /api/auth/account`, `/api/documents/*`, `/api/citations/*`, `/api/rag/*`, `/api/conversations/*`). Every incoming request verifies the Clerk session JWT (`Authorization: Bearer <token>` or `__session` cookie, with `authorizedParties` validation and optional `CLERK_JWT_KEY` for offline/air-gapped PEM verification); `req.user.id` is derived exclusively from the verified Clerk session (`user_...` string ID, never trusted from client body/query/headers).
- **Non-UUID User IDs & Safe Legacy Migration**: Migration `0011_clerk_authentication.sql` drops the legacy `sessions` table, makes `password_hash` nullable, adds `auth_provider` (`clerk` | `legacy`) and `image_url`, converts `users.id` and all `user_id` ownership columns (`documents`, `document_versions`, `document_extracted_units`, `document_chunks`, `conversations`, `messages`, `citations`, `processing_jobs`, `deletion_jobs`) from `uuid` to `text` with `ON UPDATE CASCADE`, and atomically links legacy accounts when a matching **verified** email signs in through Clerk (refusing unverified email linking with `403`).
- **Profile, Webhooks & Account Deletion**:
  - `/settings` (`/settings/[[...rest]]`) embeds Clerk's prebuilt `<UserProfile />` alongside ViralLens's self-service account deletion workflow (`DELETE /api/auth/account`).

---

## Repository Structure

```text
Virallens/
├── apps/
│   ├── web/                 # Next.js App Router frontend (Vercel target)
│   └── api/                 # Express API + background worker entry point (src/worker.ts)
├── packages/
│   └── shared/              # Shared Zod schemas, format specs & TypeScript contracts
├── docker/
│   ├── Dockerfile.api       # Standalone Express API container (root build context)
│   ├── Dockerfile.worker    # Standalone background worker container (root build context)
│   └── Dockerfile.render    # Supervised Render Free combined API + worker container
├── docs/                    # Architecture, QA/security audit, evaluation & deployment docs
├── e2e/                     # Playwright end-to-end journey specs
├── .agents/                 # Project Agent Skills
├── .github/workflows/       # CI pipeline
├── docker-compose.yml       # Local PostgreSQL (pgvector) + MinIO infrastructure
├── pnpm-workspace.yaml      # pnpm workspace definition (apps/*, packages/*)
├── package.json             # Root scripts & shared TypeScript/ESLint/Prettier tooling
├── tsconfig.base.json       # Strict TypeScript compiler defaults
├── render.yaml              # Render Blueprint for virallens-api + virallens-worker
├── fly.api.toml             # Optional Fly.io API configuration
├── fly.worker.toml          # Optional Fly.io worker configuration
└── .env.example             # Environment variable template (no real secrets)
```

> **Note on worker placement**: The background worker (`apps/api/src/worker.ts`) lives inside `@virallens/api` because it shares database repositories, storage services, extraction adapters, chunking/embedding providers, and deletion cleanup logic with the API. It compiles to `apps/api/dist/worker.js` and deploys as its own independent worker process via `docker/Dockerfile.worker` and `render.yaml`.

---

## Local Development Setup

### 1. Start Local Infrastructure (Docker Compose)

```bash
pnpm infra:up
```

This starts PostgreSQL 17 with `pgvector` (`virallens-postgres` on `POSTGRES_PORT`, default `5433`) and MinIO S3-compatible object storage (`virallens-minio` on ports `9000`/`9001`).

### 2. Configure Environment & Run Migrations

Copy `.env.example` to `.env`, fill in your Clerk keys and hosted AI provider key, then apply migrations:

```bash
pnpm install
pnpm db:migrate
```

### 3. Run Frontend, Backend API & Background Worker

- **Frontend (`http://localhost:3000`)**: `pnpm dev:web`
- **Express API (`http://localhost:4000`)**: `pnpm dev:api`
- **Combined Web + API**: `pnpm dev`
- **Background Worker** (separate terminal): `pnpm dev:worker`

---

## Production Deployment Configuration

### Vercel (Frontend — `apps/web`)

Deploy **only** `@virallens/web` to Vercel (never the Express API or background worker):

- **Root Directory**: `apps/web`
- **Install Command** (in `apps/web/vercel.json`): `cd ../.. && pnpm install --frozen-lockfile --filter @virallens/web... --filter .`
- **Build Command** (in `apps/web/vercel.json`): `cd ../.. && pnpm --filter @virallens/shared build && pnpm --filter @virallens/web build`
- **Output Directory**: `.next`
- **Required Frontend Environment Variable Names**:
  - `NEXT_PUBLIC_APP_NAME`
  - `NEXT_PUBLIC_API_URL` (HTTPS URL of the deployed Express API; `localhost` is rejected in Vercel preview/production)
  - `API_INTERNAL_URL` (optional SSR/Server-Component API base URL; falls back to `NEXT_PUBLIC_API_URL`)
  - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (`pk_live_...` in Vercel production)
  - `CLERK_SECRET_KEY` (`sk_live_...` in Vercel production; server-only, never `NEXT_PUBLIC_`)
  - `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL`, `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL`

### Render Paid Blueprint (`render.yaml`) vs Zero-Cost Render Free Docker (`docker/Dockerfile.render`)

- **`render.yaml` (Starter `$14/mo` split services)**: Defines two separate services (`virallens-api` + `virallens-worker` using `type: worker`). Because Render Free does **not** allow `type: worker` and Render Blueprints frequently prompt for a credit card, use **Manual Web Service (`Free`) + `docker/Dockerfile.render`** for ₹0 / no-card deployment.
- **`docker/Dockerfile.render` (Zero-Cost Supervised Combined Container)**: Launches `apps/api/dist/combined.js` (`ProcessSupervisor`), which optionally runs advisory-locked migrations on boot (`RUN_MIGRATIONS_ON_START=true`), enforces V8 heap bounds (`API_MAX_OLD_SPACE_MB=160`, `WORKER_MAX_OLD_SPACE_MB=220`), supervises singleton `dist/server.js` + `dist/worker.js`, wakes the worker immediately via Node IPC on uploads/deletions, backs off idle database polls (`WORKER_MAX_IDLE_POLL_MS=60000`), and frees Tesseract WASM memory after idle (`OCR_WORKER_IDLE_MS=15000`).

---

## Build, Lint, Format & Test Commands

```bash
pnpm format:check     # Verify Prettier formatting across workspace
pnpm format           # Auto-format workspace files
pnpm typecheck        # Build @virallens/shared + run tsc --noEmit across packages
pnpm lint             # Run ESLint across workspace packages
pnpm build            # Production builds for @virallens/shared, @virallens/api, and @virallens/web
pnpm test             # Run unit/module test suites across workspace packages
pnpm test:e2e         # Run Playwright E2E journey scripts (requires running API, worker, DB & storage)
```

- `POST /api/webhooks/clerk` verifies Svix signatures via `svix` `Webhook.verify` against raw JSON request bytes for `user.created`, `user.updated`, and `user.deleted`.
- Account deletion (from `/settings` or Clerk `user.deleted` webhook) deletes the Clerk user (when API-triggered), queues durable private S3/MinIO object cleanup (`deletion_jobs` with `scope = 'account'`), and hard-deletes all database records (`conversations`, `messages`, `citations`, `documents`, `document_versions`, `document_extracted_units`, `document_chunks`, `processing_jobs`, `users`).

### Authentication Environment Variables

| Variable                                          | Purpose                                                  | Required                |
| :------------------------------------------------ | :------------------------------------------------------- | :---------------------- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`               | Clerk publishable key (browser + server)                 | Yes                     |
| `CLERK_SECRET_KEY`                                | Clerk secret key (server-only, never expose to browser)  | Yes                     |
| `CLERK_JWT_KEY`                                   | Optional PEM public key for networkless JWT verification | Optional                |
| `CLERK_WEBHOOK_SECRET`                            | Svix signing secret for `POST /api/webhooks/clerk`       | Required for webhooks   |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`                   | Sign-in route (`/sign-in`)                               | Recommended             |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL`                   | Sign-up route (`/sign-up`)                               | Recommended             |
| `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL` | Post sign-in redirect (`/dashboard`)                     | Recommended             |
| `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` | Post sign-up redirect (`/dashboard`)                     | Recommended             |
| `CORS_ORIGIN`                                     | Allowed frontend origin                                  | `http://localhost:3000` |
| `NEXT_PUBLIC_API_URL`                             | Browser-accessible API base URL                          | `http://localhost:4000` |
| `API_INTERNAL_URL`                                | Server-side Next.js -> API base URL                      | `http://localhost:4000` |

### Clerk Setup Steps

1. Create or open your application in the Clerk Dashboard and copy your **Publishable Key** and **Secret Key**.
2. Set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and (if enabling Clerk webhooks) `CLERK_WEBHOOK_SECRET` in `.env` (never commit `.env`).
3. Enable your preferred sign-in methods in the Clerk Dashboard (Email/Password, Email OTP, OAuth, etc.), and configure the webhook endpoint `/api/webhooks/clerk` subscribed to `user.created`, `user.updated`, and `user.deleted` if you want background Clerk profile/deletion sync.
4. For production on `https://virallense.vercel.app`, configure live `pk_live_...` / `sk_live_...` keys on Vercel, set `CORS_ORIGIN=https://virallense.vercel.app` on the Express API, and point Clerk's app-origin proxy to `https://virallense.vercel.app/__clerk` (no `vercel.app` DNS records required; `apps/web/src/middleware.ts` includes `/__clerk/:path*`).

---

## Database Architecture

ViralLens uses **PostgreSQL 16** with the **`pgvector`** extension (`vector(1536)`) and built-in PostgreSQL full-text search (`tsvector` + GIN) as a unified transactional, relational, vector, and durable job-queue store.

### Design Principles

- **Database-enforced tenant isolation**: Core tables (`documents`, `document_versions`, `document_chunks`, `conversations`, `messages`, `citations`) carry `user_id` and composite foreign keys such as `(version_id, document_id, user_id)` and `(document_id, user_id)` so cross-user ownership mismatches are rejected at the constraint level, not only in application code.
- **Immutable document versioning**: Uploading a replacement file creates a new `document_versions` row (`version_number` incremented). A check constraint (`chk_doc_versions_active_requires_ready`) forbids marking an unready version active, and a partial unique index (`idx_document_versions_single_active`) guarantees at most one `is_active = true` version per document. Failed replacements never deactivate the prior active version.
- **Page-accurate chunk provenance**: Every `document_chunks` row references the exact `version_id` and `page_number` (`>= 1`), plus generated `tsv` (`tsvector`) and `embedding` (`vector(1536)`).
- **Hybrid search indexing**:
  - `idx_document_chunks_embedding_hnsw`: HNSW index using `vector_cosine_ops` (`<=>`).
  - `idx_document_chunks_tsv_gin`: GIN index over `to_tsvector('english', content)`.
  - `idx_document_chunks_user_version`: B-tree index scoping retrieval by `(user_id, version_id)`.
- **Durable job queues**:
  - `processing_jobs` uses `status IN ('pending', 'processing', 'completed', 'failed')`, `retry_count`, `max_attempts`, `started_at`, `completed_at`, and partial indexes supporting concurrent worker claiming via `FOR UPDATE SKIP LOCKED`.
  - `deletion_jobs` tracks external object-storage cleanup keys independently of `ON DELETE CASCADE` so storage cleanup survives hard deletion of database rows and can be retried reliably.

### Schema Overview (10 Domain Tables + Migration Tracking)

| Table               | Purpose                                            | Key Constraints / Relationships                                                                                |
| :------------------ | :------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| `users`             | Clerk-synced & migrated accounts (`text` ID PK)    | Lowercase normalized unique `email`, `auth_provider` (`clerk` \| `legacy`)                                     |
| `documents`         | Logical document owned by a user (`user_id` text)  | `user_id -> users(id)`, deferred FK `active_version_id -> document_versions(id)`                               |
| `document_versions` | Immutable uploaded file versions                   | `is_active` requires `processing_stage = 'ready'`; partial unique index `(document_id) WHERE is_active = true` |
| `document_chunks`   | Page-attributed text + `vector(1536)` + `tsvector` | Composite FK `(version_id, document_id, user_id)`, HNSW + GIN indexes                                          |
| `conversations`     | Document-scoped chat threads                       | Composite FK `(document_id, user_id) -> documents(id, user_id) ON DELETE CASCADE`                              |
| `messages`          | User & assistant messages                          | Composite FK `(conversation_id, user_id)`, `insufficient_evidence` flag                                        |
| `citations`         | Grounded links to retrieved chunks                 | Composite FK to `messages` and `document_chunks(id, version_id, document_id, user_id)`                         |
| `processing_jobs`   | Durable PDF ingestion jobs                         | Partial unique index per active version, `FOR UPDATE SKIP LOCKED` claim index                                  |
| `deletion_jobs`     | Retryable external storage cleanup queue           | Decoupled from DB cascades (`scope`: `document` \| `account`, `storage_keys` JSONB)                            |
| `schema_migrations` | Applied migration registry                         | Tracks `version`, `filename`, `checksum_sha256`, `execution_ms`, `applied_at`                                  |

---

## Starting PostgreSQL (Local Development)

1. Copy `.env.example` to `.env` if you have not already (do not commit `.env`):
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL (`pgvector/pgvector:pg16`) and wait until healthy:
   ```bash
   docker compose up -d postgres
   docker compose ps
   ```

---

## Running & Inspecting Migrations

Migrations live in `apps/api/migrations/` (`0001_*.sql` through `0011_*.sql`) and are executed in deterministic version order under a PostgreSQL advisory lock (`pg_advisory_lock`).

- **Apply all pending migrations**:
  ```bash
  pnpm db:migrate
  ```
- **Check migration status and checksum verification**:
  ```bash
  pnpm db:status
  ```

### Forward-Only Migration Policy

ViralLens uses **forward-only SQL migrations** in production:

- Already-applied migration files must never be edited (checksum mismatches fail loudly).
- Schema changes or rollbacks are performed by authoring a new numbered forward migration (e.g., `0006_*.sql`), avoiding accidental `DROP` data loss in live databases.
- In isolated local/CI test databases, integration tests spin up and tear down clean ephemeral databases (`CREATE DATABASE ...` / `DROP DATABASE ...`) to verify migrations from an empty state.

---

## Inspecting Database State

You can inspect tables, extensions, foreign keys, and indexes via `docker exec` (no host `psql` installation required):

```bash
docker exec -it virallens-postgres psql -U virallens -d virallens -c "\dt"
docker exec -it virallens-postgres psql -U virallens -d virallens -c "SELECT * FROM schema_migrations ORDER BY version;"
docker exec -it virallens-postgres psql -U virallens -d virallens -c "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';"
```

---

## Verification & Testing Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
# Run PostgreSQL integration tests (requires running Postgres container + RUN_DB_TESTS=1)
RUN_DB_TESTS=1 pnpm --filter @virallens/api test
```

---

## Schema Decisions & Trade-Offs

1. **Composite Foreign Keys vs. Application-Only Ownership Checks**: Adding `(id, user_id)` and `(id, document_id, user_id)` unique keys lets PostgreSQL reject cross-tenant links physically. _Trade-off_: slightly wider child indexes, gained defense-in-depth against IDOR bugs.
2. **Fixed `vector(1536)` Column**: Aligns with standard 1536-dim hosted embedding models (`text-embedding-3-small`) so HNSW indexing works cleanly. _Trade-off_: switching to a different embedding dimension later requires an explicit forward migration to re-dimension and re-embed active chunks.
3. **PostgreSQL Job Queue vs. Redis/BullMQ**: `processing_jobs` and `deletion_jobs` use `FOR UPDATE SKIP LOCKED` in Postgres. _Trade-off_: avoids extra Redis infrastructure and keeps job creation atomic with version writes; sufficient for moderate document ingestion throughput.
4. **HNSW Filtered Recall**: Filtering an HNSW index by `user_id` and `is_active = true` can under-fetch when a user owns a small fraction of total chunks. _Trade-off_: mitigated in Stage 8 retrieval via larger candidate limits per branch and `hnsw.iterative_scan` where supported.

---

## Document Lifecycle: Versioning, Replacement & Deletion (Stage 10)

### Document Replacement & Version History

- **`POST /api/documents/:id/replace`**: Acquires a `SELECT ... FOR UPDATE` row lock on `documents`, verifies ownership and `deleted_at IS NULL`, uploads the replacement file under a new immutable `version_id` object key, allocates `version_number = MAX(version_number) + 1` (`is_active = false`), and enqueues a new `processing_jobs` entry.
- **Uninterrupted Active Version**: While the replacement version extracts, chunks, and generates embeddings, the prior active version remains `is_active = true` and serves RAG retrieval, previews, and downloads. If extraction or embedding fails, the failed version stays `is_active = false` and can be retried via `POST /api/documents/:id/versions/:versionId/retry`.
- **Atomic Swap & Concurrency Protection**: `verifyAndActivateVersion` locks `documents` `FOR UPDATE`, verifies every chunk has completed embeddings matching the active provider/model/dimensions, atomically flips `is_active` and `documents.active_version_id`, and refuses to let a slower earlier version overwrite a newer already-active version.
- **Historical Citation Stability**: Superseded versions remain preserved (`GET /api/documents/:id/versions`, `GET /api/documents/:id/download?versionId=...`) so historical conversation citations continue to reference and preview their exact source version.

### Durable Deletion & Data Retention Policy

Because PostgreSQL and external S3/R2 storage cannot participate in a single 2PC transaction, ViralLens implements a two-phase durable deletion workflow:

1. **Immediate Quarantine (`DELETE /api/documents/:id`)**: Under a `FOR UPDATE` transaction lock, ViralLens immediately sets `documents.deleted_at = NOW()`, clears `active_version_id`, sets `is_active = false` on all versions, cancels any pending/processing ingestion jobs, and records a single `deletion_jobs` entry (`idx_deletion_jobs_active_document` prevents duplicate active jobs) holding all version `storage_keys`. Returns `202 Accepted` while cleanup is pending. All read, download, signed-URL, preview, citation-verification, and RAG retrieval endpoints immediately reject access (`404`).
2. **Verified Object Storage & Database Cleanup (`DeletionWorkerService`)**: The background worker claims pending deletion jobs with `FOR UPDATE SKIP LOCKED`, deletes every version object key from private object storage (treating missing keys/`404` idempotently), and—only after all objects are removed—executes a transaction that scrubs deleted document IDs from `conversations.selected_document_ids`, hard-deletes the `documents` row (`ON DELETE CASCADE` removes `document_versions`, `document_extracted_units`, `document_chunks` including embeddings and `tsv`, `processing_jobs`, `citations` referencing those chunks, and single-document conversations), and marks `deletion_jobs.status = 'completed'`.
3. **Failure Recovery & Audit Visibility**: Transient storage errors preserve remaining object keys and reschedule with exponential backoff (up to `max_attempts`, recoverable on worker restart via `recoverStaleJobs`). Users can monitor cleanup state and retry failed jobs via `GET /api/documents/deletions`, `GET /api/documents/deletions/:jobId`, and `POST /api/documents/deletions/:jobId/retry`.

---

## Frontend Application Structure (Stage 11)

ViralLens uses a persistent, responsive Next.js App Router shell (`AppShell`) with server-side session checks (`getServerSessionUser`) and middleware route protection:

- **`/dashboard` (Dashboard Overview)**: Real workspace metrics computed solely from authenticated database queries (total documents, ready count, processing/failed count, conversation count), recent documents with status badges and one-click `Open in Viewer`, recent conversations with direct resume links, and cleanup alerts.
- **`/documents` (Document Library & Upload)**: Drag-and-drop and multi-file upload queue with per-file progress and client/server validation, live worker polling, search + category + processing-stage filters, active vs. historical replacement status indicators, expandable version history drawers, retry actions, safe deletion confirmation dialog, and durable cleanup queue monitor.
- **`/workspace` (Chat & Evidence Workspace)**: Desktop three-region split layout (Left: multi-format PDF/document viewer; Center: persisted conversation thread with multi-document scope filtering, `Enter` to send / `Shift+Enter` for newline, insufficient-evidence alerts, and prompt-injection warnings; Right: DB-verified Citation Evidence inspector showing exact location, excerpt, relevance score, and full retrieved chunk context) with responsive mobile tab switching.
- **`/settings` (Account & Profile)**: Embeds Clerk's `<UserProfile />` for managing email, password, connected OAuth providers (Google/GitHub), and active sessions, plus ViralLens account deletion (`DELETE /api/auth/account`) that purges all documents, embeddings, conversations, and private storage objects.

---

## Zero-Cost Public Deployment Guide (Vercel + Render Free + Neon + B2 + Clerk + Gemini)

### 1. Architecture Overview

- **Vercel Hobby (`apps/web`)**: Hosts Next.js 15 App Router, static assets, Clerk middleware + `/__clerk/:path*` proxy, and cold-start wake handling (`BackendWakeNotice`).
- **Render Free Web Service (`docker/Dockerfile.render`)**: Runs `node apps/api/dist/combined.js`, supervising Express (`dist/server.js`) and the ingestion/OCR/indexing/deletion worker (`dist/worker.js`) inside one container (`0.0.0.0:$PORT`).
- **Neon Free (`pgvector`)**: Managed PostgreSQL 16 (`1 GB`, `100 CU-hrs/mo`), connected over TLS (`?sslmode=require`).
- **Backblaze B2 Private Bucket**: S3-compatible private storage (`10 GB` free); documents are never publicly readable.
- **Clerk Free**: Production authentication (`<=50,000 MRU`).
- **Google AI Studio Free Tier**: `gemini-2.5-flash` LLM + `gemini-embedding-001` (`1536` dims).

### 2. Free-Tier Limitations & Resource Constraints

- **Render Free Web Service (`$0`, no card via manual Dashboard Web Service)**: `512 MB` RAM (no swap), ~`0.1` shared vCPU, `750` free instance hours/month, **sleeps after 15 min idle** (~`50–60s` cold start), ephemeral `/tmp` filesystem.
- **Neon Free (`$0`, no card)**: `1 GB` DB storage, `100 CU-hrs/mo`, scales to zero after `5 min` idle (`~0.5–1.5s` first-query wake).
- **Backblaze B2 (`$0`, no card for private buckets)**: `10 GB` free storage, free API transactions, free egress up to `3×` monthly stored bytes.
- **Vercel Hobby (`$0`, no card)**: Strictly **non-commercial / personal** use, `100 GB` Fast Data Transfer/mo, `4.5 MB` serverless payload cap (avoided here because uploads go directly to Render API).
- **Clerk Free (`$0`, no card)**: `50,000` Monthly Retained Users (MRUs).
- **Google Gemini Free Tier (`$0`, no card)**: Strict RPM/RPD caps and `500k` embedding TPM; inputs/outputs on AI Studio Free Tier are subject to Google's free-tier product-improvement review terms.
- _Zero-cost operation depends on current provider free tiers and is not guaranteed indefinitely if traffic/storage exceeds quotas or providers change terms._

### 3. Prerequisites & Deployment Order

Create and configure external accounts in this order (no credit card required):

1. **Neon** -> Copy pooled/direct TLS `DATABASE_URL` (`?sslmode=require`).
2. **Backblaze B2** -> Create a **Private** bucket + bucket-restricted Application Key (`readFiles`, `writeFiles`, `deleteFiles`, `listBuckets`).
3. **Google AI Studio** -> Create `GEMINI_API_KEY`.
4. **Clerk** -> Create a **Production** instance (enable Email/Password, Email OTP, Google OAuth with custom Google Cloud OAuth Client ID/Secret).
5. **Render Free Web Service** -> Deploy `docker/Dockerfile.render` first to obtain `https://<render-app>.onrender.com`.
6. **Vercel Hobby** -> Deploy `apps/web` pointing to the Render API URL, then align Clerk `/__clerk` proxy (`https://<vercel-domain>/__clerk`) and `CORS_ORIGIN`.

### 4. Exact Service Setup Steps

#### Neon Setup

1. Create a Neon PostgreSQL project in US East (`aws-us-east-1`, near Render Virginia if selected).
2. Enable `pgvector` (migrations run `CREATE EXTENSION IF NOT EXISTS vector;` automatically).
3. Save the TLS connection string (`postgresql://...?sslmode=require`).

#### Backblaze B2 Setup

1. Create a **Private** bucket (Public Access disabled).
2. Copy the S3 Endpoint (e.g., `https://s3.us-east-005.backblazeb2.com`) and Region (`us-east-005`).
3. Create a bucket-restricted App Key -> record `keyID` (`STORAGE_ACCESS_KEY_ID`) and `applicationKey` (`STORAGE_SECRET_ACCESS_KEY`).

#### Render Free Setup (Manual Web Service — No Blueprint Card Prompt)

1. In Render Dashboard, click **New -> Web Service** (do **not** use Blueprints if avoiding card prompts).
2. Connect GitHub repository `SagarTalikoti/Virallens-Chat-With-Your-Documents.`, branch **`main`**, **Root Directory** left blank (repo root).
3. Language: **Docker** | Dockerfile Path: **`./docker/Dockerfile.render`** | Instance Type: **Free ($0/mo)**.
4. Health Check Path: **`/ready`**.
5. Set all Render environment variables from Section 5 below (notably `RUN_MIGRATIONS_ON_START=true`, `TRUST_PROXY=1`, `WORKER_CONCURRENCY=1`, `OCR_WORKER_IDLE_MS=15000`, `WORKER_MAX_IDLE_POLL_MS=60000`).
6. First deploy `https://<render-app>.onrender.com`, wait for migrations + `/ready` HTTP `200`, then test `/health/live` and `/ready`.

#### Vercel Setup

1. Import repository in Vercel Dashboard with **Root Directory** = `apps/web`, Framework = **Next.js**.
2. `apps/web/vercel.json` supplies the monorepo Install Command, Build Command, and `.next` Output Directory.
3. Add all Vercel environment variables from Section 5 (point `NEXT_PUBLIC_API_URL` and `API_INTERNAL_URL` to `https://<render-app>.onrender.com`), then deploy.
4. Copy the live Vercel origin into Render's `CORS_ORIGIN` (`https://virallense.vercel.app`) and redeploy Render if changed.

#### Clerk Production Setup

1. In Clerk Production Dashboard -> **Domains / Proxy**, configure app-origin proxy `https://<vercel-domain>/__clerk` (do **not** add DNS records for `*.vercel.app`).
2. Under **SSO Connections**, enable Google OAuth with custom credentials (paste Clerk's Authorized Redirect URI into Google Cloud Console).
3. Copy `pk_live_...` and `sk_live_...` into both Vercel and Render.

### 5. Complete Environment Variable Table

| Variable                                          | Consuming Service   | Required                | Where Obtained                                        | Scope                    |
| :------------------------------------------------ | :------------------ | :---------------------- | :---------------------------------------------------- | :----------------------- |
| `NODE_ENV`                                        | Render (`apps/api`) | Required                | Set `production`                                      | Server-only              |
| `LOG_LEVEL`                                       | Render (`apps/api`) | Optional (`info`)       | Config (`info` recommended)                           | Server-only              |
| `PORT`                                            | Render (`apps/api`) | Platform-injected       | Injected automatically by Render (`10000`)            | Server-only              |
| `TRUST_PROXY`                                     | Render (`apps/api`) | Required (`1`)          | Set `1` behind Render TLS proxy                       | Server-only              |
| `CORS_ORIGIN`                                     | Render (`apps/api`) | Required                | Exact Vercel origin (`https://virallense.vercel.app`) | Server-only              |
| `DATABASE_URL`                                    | Render (`apps/api`) | Required                | Neon Dashboard (`?sslmode=require`)                   | Server-only              |
| `PG_POOL_MAX`                                     | Render (`apps/api`) | Optional (`5`)          | Set `5` on Neon Free combined host                    | Server-only              |
| `RUN_MIGRATIONS_ON_START`                         | Render (`apps/api`) | Required (`true`)       | Enables advisory-locked startup migrations            | Server-only              |
| `API_MAX_OLD_SPACE_MB`                            | Render (`apps/api`) | Optional (`160`)        | API child `--max-old-space-size` cap                  | Server-only              |
| `WORKER_MAX_OLD_SPACE_MB`                         | Render (`apps/api`) | Optional (`220`)        | Worker child `--max-old-space-size` cap               | Server-only              |
| `WORKER_CONCURRENCY`                              | Render (`apps/api`) | Required (`1`)          | Keep `1` inside `512 MB` Render Free RAM              | Server-only              |
| `WORKER_POLL_INTERVAL_MS`                         | Render (`apps/api`) | Optional (`2500`)       | Base poll interval while active                       | Server-only              |
| `WORKER_MAX_IDLE_POLL_MS`                         | Render (`apps/api`) | Optional (`60000`)      | Max idle backoff before wake/next poll                | Server-only              |
| `OCR_ENABLED`                                     | Render (`apps/api`) | Optional (`true`)       | Set `true` (or `false` to disable OCR RAM spikes)     | Server-only              |
| `OCR_WORKER_IDLE_MS`                              | Render (`apps/api`) | Optional (`15000`)      | Terminates idle Tesseract WASM worker after delay     | Server-only              |
| `MAX_UPLOAD_MB`                                   | Render (`apps/api`) | Optional (`15`–`25`)    | Keep `15`–`25` MB on 512 MB Render Free               | Server-only              |
| `STORAGE_PROVIDER`                                | Render (`apps/api`) | Required (`s3`)         | Set `s3`                                              | Server-only              |
| `STORAGE_ENDPOINT`                                | Render (`apps/api`) | Required                | Backblaze B2 bucket S3 endpoint                       | Server-only              |
| `STORAGE_REGION`                                  | Render (`apps/api`) | Required                | B2 region (e.g., `us-east-005`)                       | Server-only              |
| `STORAGE_BUCKET`                                  | Render (`apps/api`) | Required                | Private B2 bucket name                                | Server-only              |
| `STORAGE_ACCESS_KEY_ID`                           | Render (`apps/api`) | Required                | Backblaze B2 Application Key ID                       | Server-only              |
| `STORAGE_SECRET_ACCESS_KEY`                       | Render (`apps/api`) | Required                | Backblaze B2 Application Key secret                   | **Secret (Server-only)** |
| `SIGNED_URL_TTL_SECONDS`                          | Render (`apps/api`) | Optional (`300`)        | Short-lived download TTL                              | Server-only              |
| `AI_PROVIDER` / `EMBEDDING_PROVIDER`              | Render (`apps/api`) | Required (`gemini`)     | Set `gemini`                                          | Server-only              |
| `LLM_MODEL` / `EMBEDDING_MODEL`                   | Render (`apps/api`) | Required                | `gemini-2.5-flash` / `gemini-embedding-001`           | Server-only              |
| `EMBEDDING_DIMENSIONS`                            | Render (`apps/api`) | Required (`1536`)       | Must match `vector(1536)` schema                      | Server-only              |
| `GEMINI_API_KEY`                                  | Render (`apps/api`) | Required                | Google AI Studio                                      | **Secret (Server-only)** |
| `NEXT_PUBLIC_APP_NAME`                            | Vercel (`apps/web`) | Optional (`ViralLens`)  | App title                                             | Browser-visible          |
| `NEXT_PUBLIC_API_URL`                             | Vercel (`apps/web`) | Required                | `https://<render-app>.onrender.com` (never localhost) | Browser-visible          |
| `API_INTERNAL_URL`                                | Vercel (`apps/web`) | Optional                | Same HTTPS Render API URL for SSR                     | Server-only              |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`               | Vercel + Render     | Required                | Clerk Production `pk_live_...`                        | Browser-visible          |
| `CLERK_SECRET_KEY`                                | Vercel + Render     | Required                | Clerk Production `sk_live_...`                        | **Secret (Server-only)** |
| `CLERK_JWT_KEY`                                   | Vercel + Render     | Optional                | Clerk PEM verification key                            | Server-only              |
| `CLERK_WEBHOOK_SECRET`                            | Render (`apps/api`) | Optional                | Clerk Webhook signing secret (`whsec_...`)            | **Secret (Server-only)** |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`                   | Vercel (`apps/web`) | Required (`/sign-in`)   | Route path                                            | Browser-visible          |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL`                   | Vercel (`apps/web`) | Required (`/sign-up`)   | Route path                                            | Browser-visible          |
| `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL` | Vercel (`apps/web`) | Optional (`/dashboard`) | Route path                                            | Browser-visible          |
| `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` | Vercel (`apps/web`) | Optional (`/dashboard`) | Route path                                            | Browser-only redirect    |

### 6. Migrations, Health Checks & Troubleshooting

- **Migrations**: With `RUN_MIGRATIONS_ON_START=true`, `combined.js` runs `ensureDatabaseMigratedOnStart()` under `pg_advisory_lock` before booting API/worker, aborting startup on failure. Or run manually via `DATABASE_URL="..." pnpm --filter @virallens/api build && DATABASE_URL="..." pnpm db:migrate:prod`.
- **Health Checks**:
  - `GET https://<render-app>.onrender.com/health/live` -> `200 { status: "ok" }`
  - `GET https://<render-app>.onrender.com/ready` (or `/health/ready`) -> `200 { status: "ok", checks: { postgres: "up", pgvector: "up" } }` (`503` if DB unreachable)
- **Troubleshooting**:
  - _First request hangs or shows "Waking document service"_: Normal Render Free spin-down recovery (~30–60s). Wait for auto-refresh or click **Retry now**.
  - _Worker OOM (`exit 137` / `SIGKILL`) on large scanned PDFs_: `512 MB` hard container cap exceeded during `@napi-rs/canvas` + Tesseract WASM OCR. Confirm `WORKER_CONCURRENCY=1`, `API_MAX_OLD_SPACE_MB=160`, `WORKER_MAX_OLD_SPACE_MB=220`, `OCR_WORKER_IDLE_MS=15000`, or set `OCR_ENABLED=false` if hosting only text PDFs.
  - _429 from Gemini during embedding batches_: Free Tier RPM/TPM quota exceeded; lower `EMBEDDING_BATCH_SIZE` (e.g., `16`) and retry version.
  - _CORS / `CSRF_ORIGIN_MISMATCH`_: Verify Render `CORS_ORIGIN` matches the exact Vercel `https://` origin with no trailing slash.

### 7. Evaluator Testing Flow (Zero Evaluator API Keys Needed)

1. Open the deployed Vercel URL (`https://<vercel-domain>`) and sign up via Email/Password, Email OTP, or Google OAuth.
2. Upload a text PDF (plus optionally DOCX, CSV, or small scanned PDF/image). No client API keys are required—keys stay server-side on Render.
3. Observe status transitions (`uploaded -> extracting -> chunking -> embedding -> ready`) and ask natural-language questions in `/workspace`.
4. Click numbered inline citations `[1]` to verify exact page/row/line navigation, test an unanswerable question to confirm honest insufficient-evidence refusal, upload a v2 replacement, and test permanent deletion.
