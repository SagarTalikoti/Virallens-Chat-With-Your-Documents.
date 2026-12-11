# ViralLens — Application Security Checklist

Audit verification of core security controls across `apps/web`, `apps/api`, `packages/shared`, and `apps/api/migrations/`.

---

## Checklist

- [x] **Authentication & JWT Verification (`Passed` in unit tests & code audit; `Not tested` live OAuth/OTP flows):**
  - `apps/api/src/middleware/require-auth.ts` verifies Clerk session JWTs server-side via `@clerk/express` `verifyToken` (`secretKey`, optional `jwtKey`, `authorizedParties` matched to `CORS_ORIGIN`).
  - Rejects missing, tampered, expired, or wrong-`azp` tokens with `401 Unauthorized`.
  - User identity (`req.user.id`) is derived strictly from verified Clerk `sub`; client headers (`X-User-Id`) and body IDs are ignored (`auth.unit.test.ts`).
  - Next.js `apps/web/src/middleware.ts` protects `/dashboard`, `/documents`, `/workspace`, and `/settings` and routes `/__clerk/:path*` auto-proxy requests cleanly.

- [x] **Tenant Isolation & IDOR Prevention (`Passed` code audit across all repositories; DB tests `Blocked` offline):**
  - All SQL queries across `documents.repo.ts`, `ingestion.repo.ts`, `indexing.repo.ts`, `retrieval.repo.ts`, `rag.repo.ts`, `citations.repo.ts`, and `deletion.repo.ts` bind `user_id = $authUserId` and use composite foreign keys (`0011_clerk_authentication.sql`).
  - Missing or unowned resources consistently return `404` without exposing cross-tenant titles or metadata.

- [x] **SQL Injection & Database Integrity (`Passed` code audit):**
  - All SQL queries use `$1, $2, ...` parameterized placeholders via `pg`. Dynamic search filters in `documents.repo.ts` push bound values into a `params` array with indexed placeholders.

- [x] **Upload Security & File Validation (`Passed` in `file-inspector.test.ts`):**
  - Enforces size limit (`MAX_UPLOAD_MB` via Multer + stat check), blocks empty `0`-byte files (`EMPTY_FILE`), blocks dangerous extensions (`DANGEROUS_EXTENSIONS`), and rejects PE/ELF/Mach-O/shebang executable binaries (`EXECUTABLE_FILE_FORBIDDEN`).
  - Validates magic bytes and internal ZIP/OLE2 structure; blocks ZIP slip traversal (`../`, `\`), decompression bombs (`maxArchiveEntries`, `maxArchiveUncompressedBytes`, `maxCompressionRatio`), VBA macros (`MACRO_FILES_FORBIDDEN`), encrypted OOXML wrappers (`PASSWORD_PROTECTED_FILE`), XML DTD `ENTITY` XXE (`UNSAFE_XML_ENTITY`), and spoofed `<svg>` uploads (`FORBIDDEN_FILE_TYPE`).

- [x] **Private Object Storage & Signed URLs (`Passed` code audit; live B2 calls `Not tested`):**
  - `S3StorageProvider` uses private bucket credentials on the server (`apps/api` and worker only).
  - Storage keys use UUIDs (`users/{userId}/documents/{docId}/versions/{versionId}.{ext}`), eliminating raw user filename path traversal.
  - Presigned download URLs expire within `SIGNED_URL_TTL_SECONDS` (`30–3600`, default `300s`); inline document streaming sets `Content-Security-Policy: sandbox; default-src 'none'`, `X-Content-Type-Options: nosniff`, and `Cache-Control: private, no-store` (`citations.routes.ts`).
  - Raw active HTML/SVG/XML inline streaming is rejected with HTTP `415` (`SAFE_INLINE_FORMATS`).

- [x] **Prompt Injection & AI Security (`Passed` in `llm-and-prompt.test.ts` and `rag.security.test.ts`):**
  - Document chunks, user queries, and recent conversation history pass through `inspectAndEscapeUntrustedText()` (replacing `<|im_start|>`/`<|im_end|>` control tokens before `<`/`>` escaping).
  - System rules isolate `<retrieved_sources>` as untrusted passive data and forbid rule overrides or secret/prompt disclosure.
  - Server resolves citations strictly against the retrieved DB candidate handle map (`E1..Ek`); hallucinated handles are stripped and zero-citation positive claims fail closed to `INSUFFICIENT_EVIDENCE_MESSAGE`.

- [x] **XSS & UI Sanitization (`Passed` code audit & viewer design):**
  - Extracted units (`HTML`, `XML`, `EML`, `Markdown`, `PDF` text) are rendered inside React text nodes (`<pre>`, `<td>`, `<HighlightText>`) without `dangerouslySetInnerHTML`, preventing script/macro/iframe execution.

- [x] **CSRF, CORS, Headers, Rate Limiting & Secrets (`Passed` code audit & `auth.unit.test.ts`):**
  - `helmet` security headers (`x-powered-by` disabled); strict `CORS_ORIGIN` allowlist (supports comma-separated origins); `TRUST_PROXY` support for proxy IP rate limiting (`globalLimiter`, `uploadLimiter`, `ragLimiter`).
  - `createCsrfOriginMiddleware` validates `Origin`/`Referer` and blocks unguarded cookie mutations (`CSRF_ORIGIN_MISMATCH`, `CSRF_PROTECTION_REQUIRED`).
  - Svix webhook verification (`/api/webhooks/clerk`) runs over raw JSON bytes before `express.json()`.
  - Pino logger redacts `req.headers.authorization`, `req.headers.cookie`, `res.headers['set-cookie']`, passwords, tokens, and API keys; Gemini/OpenAI/Anthropic error helpers redact `AIza...` / `sk-...` tokens before surfacing error summaries.
  - `.env` is gitignored; `.env.example` contains placeholders only; zero server API keys appear in `NEXT_PUBLIC_*`.

- [ ] **Remaining Operational Hardening (`Not implemented` / Operational):**
  - Replace single-instance in-memory rate-limit counters with a distributed store (e.g., Redis) if deploying multiple horizontal API replicas.
  - Verify live Clerk Dashboard `/__clerk` proxy on `https://virallense.vercel.app/__clerk` and private Backblaze B2 bucket public-access block in production cloud settings.
