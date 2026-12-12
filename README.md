# ViralLens — Chat With Your Documents

Production-minded document intelligence platform built as a strict TypeScript pnpm monorepo using **Next.js 15 App Router**, **Express**, **PostgreSQL (`pgvector` + FTS)**, **Clerk authentication**, **S3-compatible private object storage**, and **hosted Gemini / OpenAI / Anthropic LLM & embedding providers**.

> **Core Principle:** _A trustworthy answer is more important than an answer to every question._ Every factual claim must map to retrieved evidence from the authenticated user's active document version, or explicitly report insufficient evidence.

---

## Live Architecture

```text
User Browser (HTTPS)
   │
   ├──► Vercel (`apps/web`, Next.js 15 + Clerk `/__clerk` proxy)
   │       ├── `/`               Landing page
   │       ├── `/sign-in`        Clerk auth + Google OAuth / Email OTP
   │       ├── `/dashboard`      Minimal upload studio + Lottie "Preparing..." -> auto-workspace
   │       ├── `/workspace`      Split PDF/document viewer (Vertical & Slide) + Grounded Chat
   │       └── `/settings`       Account profile, security & data/account deletion
   │
   └──► Render Docker Web Service (`apps/api/dist/combined.js`)
           ├── Express API (`server.js`)   JWT auth, CSRF, rate limits, uploads, RAG, signed downloads
           ├── Worker (`worker.js`)        `FOR UPDATE SKIP LOCKED` extraction, OCR, chunking, embeddings, cleanup
           │
           ├──► Neon Managed PostgreSQL 16 + `pgvector` (HNSW `vector(1536)` + GIN `tsvector`)
           ├──► Backblaze B2 / S3-Compatible Private Object Storage (no public URLs)
           └──► Hosted LLM & Embeddings (Gemini 3.5 Flash Lite + `gemini-embedding-001`)
```

---

## Repository Structure

```text
Virallens/
├── apps/
│   ├── web/                     # Next.js 15 App Router frontend (Vercel target)
│   │   ├── public/              # Static assets & local pdf.worker.min.mjs
│   │   ├── src/
│   │   │   ├── app/             # App Router routes (/, /dashboard, /workspace, /settings, /sign-in, /sign-up)
│   │   │   ├── components/      # AppShell, upload studio, split chat workspace, PDF/multi-format viewers, Lottie/Lenis
│   │   │   └── lib/             # Typed API client, Clerk SSR session checks, Vercel/runtime env validation
│   │   ├── next.config.ts
│   │   └── vercel.json
│   └── api/                     # Express API + background worker (`@virallens/api`)
│       ├── migrations/          # Forward-only SQL migrations (0001..0011)
│       └── src/
│           ├── config/          # Zod-validated environment configuration
│           ├── db/              # Advisory-locked migrator & startup migration runner
│           ├── lib/             # Pool, error types, structured logger, AI provider abstractions
│           ├── middleware/      # Clerk JWT auth, CSRF origin check, request ID, safe error handler
│           ├── modules/         # auth, documents, uploads, ingestion (OCR), chunking, embeddings, indexing, retrieval, rag, citations, deletion, health
│           ├── combined.ts      # Supervised API + worker entrypoint for single-container PaaS (Render Free)
│           ├── server.ts        # Standalone Express API entrypoint
│           └── worker.ts        # Standalone durable job worker entrypoint
├── packages/
│   └── shared/                  # Shared Zod schemas, API contracts, format registry, TypeScript types
├── docker/
│   ├── Dockerfile.api           # Standalone API container
│   ├── Dockerfile.worker        # Standalone worker container
│   └── Dockerfile.render        # Zero-cost supervised API + worker container (`combined.js`)
├── docs/                        # Production deployment runbook, infrastructure analysis, QA/security audit & RAG evaluation
├── e2e/                         # Playwright end-to-end journey specs
├── .agents/skills/              # Project Agent Skills
├── .github/workflows/ci.yml     # GitHub Actions CI (format, typecheck, lint, build, migrations, DB integration tests)
├── docker-compose.yml           # Local PostgreSQL (pgvector) + RustFS S3 storage
├── neon.ts                      # Neon branch policy configuration (`@neon/config`)
├── render.yaml                  # Multi-service Render Starter Blueprint (API + dedicated worker)
├── fly.api.toml                 # Optional Fly.io API deployment config
├── fly.worker.toml              # Optional Fly.io worker deployment config
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── eslint.config.mjs
└── .env.example                 # Environment template (placeholders only)
```

---

## Quick Local Setup

### Prerequisites

- **Node.js** `>= 22.0.0` & **pnpm** `>= 10.0.0` (`packageManager: pnpm@12.23.0`)
- **Docker** (for local `pgvector` PostgreSQL + S3-compatible object storage, or point `.env` to Neon + Backblaze B2)

### 1. Start Local Infrastructure

```bash
pnpm infra:up
```

Starts `virallens-postgres` (`pgvector/pgvector:pg16` on port `5433`) and `virallens-s3` (`rustfs/rustfs` on ports `9000` / `9001`).

### 2. Configure `.env` & Install Dependencies

```bash
cp .env.example .env
pnpm install
```

Fill in `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and `GEMINI_API_KEY` (or OpenAI/Anthropic credentials) in `.env`.

### 3. Apply Migrations & Run Services

```bash
pnpm db:migrate
pnpm dev            # Runs Next.js (http://localhost:3000) + Express API (http://localhost:4000)
pnpm dev:worker     # Separate terminal: runs ingestion & deletion background worker
```

---

## Production Cloud Deployment

Detailed runbooks and cost comparisons live in [docs/PRODUCTION_DEPLOYMENT.md](docs/PRODUCTION_DEPLOYMENT.md) and [docs/PRODUCTION_INFRASTRUCTURE.md](docs/PRODUCTION_INFRASTRUCTURE.md).

| Layer                         | Recommended Free/Low-Cost Service | Configuration                                                                                                 |
| :---------------------------- | :-------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| **Frontend (`apps/web`)**     | **Vercel Hobby**                  | Root Directory: `apps/web` (uses `apps/web/vercel.json`)                                                      |
| **API + Worker (`apps/api`)** | **Render Free Web Service**       | Docker runtime, `docker/Dockerfile.render`, health check `/ready`, `WORKER_CONCURRENCY=1`                     |
| **PostgreSQL + `pgvector`**   | **Neon Free**                     | `DATABASE_URL` with `?sslmode=require`, `RUN_MIGRATIONS_ON_START=true`                                        |
| **Private File Storage**      | **Backblaze B2 / Cloudflare R2**  | Private bucket (`STORAGE_PROVIDER=s3`, `STORAGE_FORCE_PATH_STYLE=true`)                                       |
| **Authentication**            | **Clerk Production**              | App-origin proxy `/__clerk/:path*` on `*.vercel.app`                                                          |
| **AI (LLM + Embeddings)**     | **Google Gemini API**             | `AI_PROVIDER=gemini`, `LLM_MODEL=gemini-3.5-flash-lite`, `EMBEDDING_MODEL=gemini-embedding-001` (`1536` dims) |

> **Tip for Render Free persistence:** Ping `https://<your-render-service>.onrender.com/health/live` every 10 minutes using UptimeRobot or cron-job.org to keep the API and background worker awake.

---

## Verification, Build & Quality Commands

```bash
pnpm format:check   # Prettier formatting check
pnpm typecheck      # Build @virallens/shared and typecheck all workspaces
pnpm lint           # ESLint across packages & apps
pnpm build          # Production builds (@virallens/shared, @virallens/api, @virallens/web)
pnpm test           # Unit tests across workspaces
RUN_DB_TESTS=1 pnpm --filter @virallens/api test   # PostgreSQL + pgvector integration suite
pnpm test:e2e       # Playwright end-to-end suites
pnpm db:migrate     # Apply pending SQL migrations (use db:migrate:prod after build)
pnpm db:status      # Inspect applied migrations and SHA-256 checksums
```

---

## Engineering Reference

### 1. Authentication & Tenant Isolation

- **Clerk (`@clerk/nextjs` + `@clerk/express`)**: Middleware (`apps/web/src/middleware.ts`) protects `/dashboard`, `/documents` (redirects cleanly to `/dashboard`), `/workspace`, and `/settings` while routing `/__clerk/:path*`.
- **Server-Verified Identity**: Express validates every `Authorization: Bearer <token>` JWT against Clerk's public keys (`authorizedParties` derived from `CORS_ORIGIN`). Client-supplied user IDs are never trusted.
- **External Account Cleanup & Safe Legacy Migration**: Migration `0011_clerk_authentication.sql` uses Clerk `text` user IDs with `ON UPDATE CASCADE`. If an account is deleted externally in Clerk and the verified owner re-registers with the same email, `AuthService.authenticateClerkUser()` verifies the previous Clerk ID returns `404` before purging orphaned local data (`DELETE` cascade + storage cleanup).

### 2. Multi-Format Ingestion & Private Storage (32 Formats + 2 Explicit Rejections)

- **Content-Inspected Uploads**: `POST /api/documents/upload` validates magic bytes, UTF-8 text checks, ZIP entry/ratio/size bomb caps (`yauzl`), blocks executables/macros/XXE/SVG XSS, and streams files to private S3/B2 object storage under `users/{userId}/documents/{documentId}/{versionId}.{ext}`.
- **Supported Extractors**:
  - **Documents**: `pdf`, `docx`, `doc`, `txt`, `rtf`, `odt`
  - **Spreadsheets**: `xlsx`, `csv`, `ods`
  - **Presentations**: `pptx`, `odp`
  - **Web & Data**: `html`/`htm`, `xml`, `json`, `markdown`/`md`
  - **Email**: `eml`, `msg`
  - **Images (OCR)**: `png`, `jpg`/`jpeg`, `tiff`, `webp` (`tesseract.js` + local `@tesseract.js-data/eng`)
  - **Source Code**: `js`, `ts`, `jsx`, `tsx`, `py`, `go`, `java`, `c`, `cpp`, `sql`, `css` (static read, never executed)
- **Scanned PDFs & Unsupported Formats**: Image-only PDFs are rasterized (`@napi-rs/canvas`) and OCR'd when `OCR_ENABLED=true`. Legacy binary `.xls` and `.ppt` are explicitly identified via OLE2 headers and rejected with conversion guidance rather than silently failing.

### 3. Chunking, Vector Indexing & Hybrid Grounded RAG

- **Structure-Aware Chunking**: Preserves page boundaries (PDF), slide boundaries (`pptx`/`odp`), table headers across splits (`xlsx`/`csv`/tables), section headings, and source line ranges (`CHUNK_TARGET_TOKENS=450`, `CHUNK_MAX_TOKENS=600`, `CHUNK_OVERLAP_TOKENS=80`).
- **Scoped Hybrid Search**: `RetrievalRepository` queries `document_chunks` (`vector(1536)` HNSW `vector_cosine_ops` + `tsvector` GIN) inside a `READ ONLY` transaction strictly filtered by `user_id`, `is_active = true`, `processing_stage = 'ready'`, and `deleted_at IS NULL`, then fuses ranks via Reciprocal Rank Fusion (`RAG_RRF_K=60`) and `HeuristicLexicalReranker`.
- **Fail-Closed Evidence Gate & Prompt-Injection Defense**: Weak/missing anchor evidence aborts before calling the LLM and returns an honest insufficient-evidence response. Untrusted chunks are escaped and wrapped inside `<evidence>` delimiters; citations returned by the LLM are verified server-side against `document_chunks` composite foreign keys.

### 4. Document Viewer, Versioning & Durable Deletion

- **Frontend Workspace (`/workspace`)**: Split PDF/multi-format viewer (Vertical continuous scroll & Single-page Slide toggle, lazy `IntersectionObserver` rendering, `Auto Fit` zoom) paired with optimistic Lenis-scrolled chat and clickable `[1]` page citations.
- **Immutable Atomic Replacement (`POST /api/documents/:id/replace`)**: Keeps the previous active version searchable until extraction and 100% of chunk embeddings succeed. Historical citations remain anchored to their originating `versionId`.
- **Two-Phase Deletion (`DELETE /api/documents/:id`, `DELETE /api/auth/account`)**: Immediately quarantines records (`deleted_at = NOW()`, `is_active = false`), removes objects from private S3/B2 storage via retryable `deletion_jobs`, and hard-deletes remaining rows only after object cleanup finishes.

### 5. Database Schema & Migrations

10 domain tables + `schema_migrations` across `apps/api/migrations/0001_*.sql`–`0011_*.sql` (`users`, `documents`, `document_versions`, `document_extracted_units`, `document_chunks`, `conversations`, `messages`, `citations`, `processing_jobs`, `deletion_jobs`), enforced with composite tenant-ownership foreign keys and a forward-only SQL migration policy under `pg_advisory_lock`.

---

## Documentation Index

- [docs/PRODUCTION_DEPLOYMENT.md](docs/PRODUCTION_DEPLOYMENT.md) — Production environment variables, migration runbook, and smoke tests
- [docs/PRODUCTION_INFRASTRUCTURE.md](docs/PRODUCTION_INFRASTRUCTURE.md) — Cloud provider cost & free-tier limit analysis
- [docs/QA_SECURITY_AUDIT.md](docs/QA_SECURITY_AUDIT.md) — Security & reliability audit notes
- [docs/SECURITY_CHECKLIST.md](docs/SECURITY_CHECKLIST.md) — Security controls checklist
- [docs/RAG_EVALUATION.md](docs/RAG_EVALUATION.md) — Grounded retrieval & abstention evaluation
- [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md) — Recorded test suite verification
