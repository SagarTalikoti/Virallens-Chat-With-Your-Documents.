# ViralLens — Stage 12 Test Execution Results

- **Branch:** `stage12-qa-security`
- **Verification Environment:** Windows host (offline sandbox for `pnpm` test/build; Docker Desktop Linux engine pipe absent; `postgresql-x64-18` local service lacks `pgvector`)
- **Rule Applied:** Every status below reflects actual execution after Stage 12 edits. Skipped or environment-blocked suites are reported explicitly as `Blocked` or `Not tested`.

---

## 1. Command Summary

| Check                                   | Command                                              | Outcome                                  | Counts / Exact Result                                                         | Notes                                                                                                                                                  |
| :-------------------------------------- | :--------------------------------------------------- | :--------------------------------------- | :---------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Formatting**                          | `pnpm format:check`                                  | **Passed**                               | All matched files pass Prettier                                               | Verified after Stage 12 formatting fixes.                                                                                                              |
| **TypeScript Strict Check**             | `pnpm typecheck`                                     | **Passed**                               | 3 workspace packages (`shared`, `api`, `web`) = 0 errors                      | Strict mode enabled (`tsc --noEmit`).                                                                                                                  |
| **ESLint**                              | `pnpm lint`                                          | **Passed**                               | 3 workspace packages (`shared`, `api`, `web`) = 0 errors, 0 warnings          | Enforces `@typescript-eslint` type-checked rules.                                                                                                      |
| **Production Build**                    | `pnpm build`                                         | **Passed**                               | `shared`, `api`, and `web` (`next build`) succeeded                           | Verified bundling without errors.                                                                                                                      |
| **API Unit & Mock Suites**              | `pnpm --filter @virallens/api test`                  | **Passed** (with DB/Live suites skipped) | **10 files passed (43 tests passed)**; **9 files skipped (29 tests skipped)** | Offline unit + Supertest HTTP + Tesseract OCR + scanned PDF rasterization + security/prompt tests executed.                                            |
| **Web Unit Suite**                      | `pnpm --filter @virallens/web test`                  | **Passed**                               | **1 file passed (3 tests passed)**                                            | `text-highlight.test.ts`.                                                                                                                              |
| **PostgreSQL + `pgvector` Integration** | `RUN_DB_TESTS=1 pnpm test`                           | **Blocked**                              | `9` DB integration files (`27` tests) skipped                                 | Blocked: Docker Desktop pipe `//./pipe/dockerDesktopLinuxEngine` offline; local Windows Postgres 18 lacks `pgvector`.                                  |
| **Live Hosted AI Integration**          | `RUN_LIVE_EMBEDDING_TESTS=1`, `RUN_LIVE_LLM_TESTS=1` | **Not tested**                           | `2` live API tests skipped                                                    | Requires opt-in live API test flags (`OPENAI_API_KEY` / live network outside sandbox).                                                                 |
| **Playwright Browser E2E**              | `pnpm test:e2e`                                      | **Blocked**                              | `3` scripts (`stage9`, `stage10`, `stage11`) not run in this audit turn       | Blocked: requires running PostgreSQL (`pgvector`) + S3 container (`localhost:5433` / `9000`). Previously verified in Clerk migration commit `24f98f0`. |

---

## 2. Detailed Suite Breakdown (`apps/api` & `apps/web`)

### Passed Suites (Executed After Final Code Fixes)

1. `apps/api/src/modules/uploads/file-inspector.test.ts` — **4 passed**:
   - Multi-format magic-byte validation across all 7 categories (PDF, DOCX, DOC, TXT, RTF, ODT, XLSX, CSV, ODS, PPTX, ODP, HTML, XML, JSON, Markdown, EML, MSG, PNG, JPG, TIFF, WEBP, JS/TS/JSX/TSX/PY/GO/JAVA/C/CPP/SQL/CSS).
   - Rejects archive bombs, ZIP slip (`../`), VBA macros (`vbaProject.bin`), XXE (`<!ENTITY`), corrupted truncated PDF, invalid JSON, NUL bytes in text, encrypted OOXML (`EncryptedPackage` -> `PASSWORD_PROTECTED_FILE`), padded >512B standalone `<svg>` spoofing, and empty 0-byte uploads, while allowing valid JSX `<svg>` icons in `.tsx`.
2. `apps/api/src/modules/auth/auth.unit.test.ts` — **4 passed**:
   - Clerk JWT verification deriving `userId` exclusively from verified token (ignoring `X-User-Id` spoofing).
   - Rejects missing, wrong-key, expired, and unauthorized-party (`azp`) tokens with `401`.
   - Verifies Clerk Svix webhook signatures (`user.created`, `user.deleted`) and rejects tampered payloads (`401`).
   - Verifies multi-origin `CORS_ORIGIN`, cookie `__session` CSRF enforcement (`403 CSRF_ORIGIN_MISMATCH`, `403 CSRF_PROTECTION_REQUIRED`), and `DELETE /api/auth/account` tenant isolation.
3. `apps/api/src/modules/ingestion/extractors.test.ts` — **5 passed**:
   - Multi-page PDF text + page provenance + table alignment + embedded prompt-injection string preserved strictly as untrusted data.
   - Real DOCX, ODT (including nested `<text:section><text:list><text:list-item>`), ODS (including 65-row slicing into rows `1–51` and `52–66`), PPTX (numeric slide ordering), and ODP.
   - XLSX, CSV, RTF, HTML, XML, JSON, Markdown, TXT, EML, source code line-range extraction.
   - Offline Tesseract OCR across PNG, JPEG, WEBP **and real synthetic image-only scanned PDF rasterized via `createNodePdfPageRasterizer()` + `TesseractOcrProvider`**; confirms `xls` and `ppt` return `null` (unsupported).
4. `apps/api/src/modules/llm/llm-and-prompt.test.ts` — **5 passed | 1 skipped**:
   - Retries transient `429`/`503`, redacts leaked API keys in provider errors, handles timeouts (`LLM_TIMEOUT`), tests OpenAI/Gemini/Anthropic request formatting, detects and neutralizes `<|im_start|>`/`<|im_end|>` control tokens + `<system>`/`</evidence>` XML tags across chunks, user prompts, and multi-turn history. _(1 live OpenAI call skipped.)_
5. `apps/api/src/modules/rag/rag.security.test.ts` — **3 passed** _(New Stage 12 suite)_:
   - Drops hallucinated `[E99]` LLM citation handles and fails closed to `INSUFFICIENT_EVIDENCE_MESSAGE` when 0 valid citations remain.
   - Detects injection signals in BOTH malicious user questions and poisoned chunks while preserving valid `[1]` citations (`pageNumber`, `chunkId`).
   - Short-circuits before invoking the LLM when retrieval marks evidence insufficient.
6. `apps/api/src/modules/embeddings/embeddings.test.ts` — **6 passed | 1 skipped**. _(1 live OpenAI embedding call skipped.)_
7. `apps/api/src/modules/health/health.test.ts` — **5 passed**.
8. `apps/api/src/modules/chunking/chunker.service.test.ts` — **5 passed**.
9. `apps/api/src/modules/retrieval/retrieval.test.ts` — **4 passed**.
10. `apps/api/src/db/migrator.test.ts` — **2 passed**.
11. `apps/web/src/components/viewers/text-highlight.test.ts` — **3 passed**.

---

## 3. Reproducible Commands for Blocked Integration & E2E Runs

Once Docker Desktop (PostgreSQL + `pgvector` and local S3/MinIO) is running locally:

```bash
# 1. Start local PostgreSQL + pgvector and S3/RustFS
pnpm infra:up

# 2. Apply migrations 0001..0011
pnpm db:migrate

# 3. Execute all unit + database + RAG evaluation + lifecycle integration suites
RUN_DB_TESTS=1 pnpm test

# 4. Build and run Playwright end-to-end browser journeys (desktop + mobile)
pnpm build
pnpm test:e2e
```
