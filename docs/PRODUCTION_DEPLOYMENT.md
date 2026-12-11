# ViralLens — Production Deployment Runbook

## 1. Architecture Diagram

```text
+-----------------------------------------------------------------------+
|                         User Browser (HTTPS)                          |
+----------------------+------------------------------------------------+
                       |
                       v
+----------------------------------------------+
| Vercel: apps/web (Next.js App Router)        |
| Domain: https://virallense.vercel.app        |
| - Clerk middleware & /__clerk/:path* proxy   |
+------+-------------------------------+-------+
       |                               |
       | (Clerk Auth / OAuth / OTP)    | (HTTPS + Clerk Bearer JWT)
       v                               v
+----------------------+   +--------------------------------------------+
| Clerk Production     |   | Express API: apps/api (dist/server.js)     |
| pk_live_ / sk_live_  |   | - /health, /ready, /api/*                  |
| Authorized Origin +  |   | - Helmet, CORS allowlist, Rate Limits      |
| App Proxy /__clerk   |   | - Clerk verifyToken + Zod + SQL Ownership  |
+----------------------+   +------+-------------------+-----------------+
                                  |                   |
          +-----------------------+                   |
          |                                           v
          v                           +----------------------------------+
+------------------------------+      | Backblaze B2 Private Bucket      |
| Neon PostgreSQL 16 + pgvector|      | us-east-005 (S3 API, signed URLs)|
| - 11 migrations (vector 1536)|      +---------------+------------------+
| - processing_jobs / deletions|                      ^
+---------------+--------------+                      |
                ^                                     |
                | (FOR UPDATE SKIP LOCKED polling)    |
+---------------+-------------------------------------+-----------------+
| Background Worker: apps/api (dist/worker.js)                          |
| - Multi-format extraction, PDF rasterizer + Tesseract OCR             |
| - Chunking + Gemini Embeddings (1536d) + Atomic Version Activation    |
| - Durable deletion S3/DB cleanup                                      |
+---------------------------------+-------------------------------------+
                                  |
                                  v
                     +---------------------------+
                     | Google Gemini API         |
                     | - gemini-2.5-flash (LLM)  |
                     | - gemini-embedding-001    |
                     +---------------------------+
```

---

## 2. Environment Variables Matrix

Never commit `.env` or share secrets across Development, Preview, and Production. Never place server secrets in `NEXT_PUBLIC_*`.

### A. Vercel (`apps/web`) — Production & Preview

| Variable                            | Sensitivity | Target                                        | Notes                                                                                 |
| :---------------------------------- | :---------- | :-------------------------------------------- | :------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Public      | Prod (`pk_live_...`), Preview (`pk_test_...`) | Live key for `virallense.vercel.app`.                                                 |
| `CLERK_SECRET_KEY`                  | **Secret**  | Prod (`sk_live_...`), Preview (`sk_test_...`) | Server-only Next.js Clerk middleware key.                                             |
| `NEXT_PUBLIC_API_URL`               | Config      | Production API HTTPS URL                      | e.g., `https://virallens-api.fly.dev` or Render HTTPS URL. Never `localhost` in prod. |
| `API_INTERNAL_URL`                  | Config      | Same Production API HTTPS URL                 | Used by Next.js Server Components (`server-documents.ts`, `page.tsx`).                |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`     | Config      | `/sign-in`                                    | Matches App Router route.                                                             |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL`     | Config      | `/sign-up`                                    | Matches App Router route.                                                             |

### B. Express API (`apps/api` — `dist/server.js`)

| Variable                             | Required Value / Guidance                                                                    |
| :----------------------------------- | :------------------------------------------------------------------------------------------- |
| `NODE_ENV`                           | `production`                                                                                 |
| `LOG_LEVEL`                          | `info`                                                                                       |
| `API_PORT`                           | `4000` (or platform `$PORT` mapped to `API_PORT`)                                            |
| `TRUST_PROXY`                        | `1` _(Required behind Fly.io / Render / Railway TLS reverse proxy for per-IP rate limiting)_ |
| `CORS_ORIGIN`                        | `https://virallense.vercel.app` _(Comma-separated if adding preview/custom domain)_          |
| `DATABASE_URL`                       | Dedicated Neon production TLS Postgres URL (`?sslmode=require`)                              |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`  | Production `pk_live_...`                                                                     |
| `CLERK_SECRET_KEY`                   | Production `sk_live_...`                                                                     |
| `CLERK_WEBHOOK_SECRET`               | Optional `whsec_...` from Clerk Webhook -> `<API_URL>/api/webhooks/clerk`                    |
| `STORAGE_PROVIDER`                   | `s3`                                                                                         |
| `STORAGE_ENDPOINT`                   | `https://s3.us-east-005.backblazeb2.com`                                                     |
| `STORAGE_REGION`                     | `us-east-005`                                                                                |
| `STORAGE_BUCKET`                     | Dedicated private production bucket (e.g., `virallens-prod-private`)                         |
| `STORAGE_ACCESS_KEY_ID`              | Bucket-restricted B2 production Key ID                                                       |
| `STORAGE_SECRET_ACCESS_KEY`          | Bucket-restricted B2 production Application Key                                              |
| `STORAGE_FORCE_PATH_STYLE`           | `true`                                                                                       |
| `AI_PROVIDER` / `EMBEDDING_PROVIDER` | `gemini`                                                                                     |
| `LLM_MODEL` / `EMBEDDING_MODEL`      | `gemini-2.5-flash` / `gemini-embedding-001`                                                  |
| `EMBEDDING_DIMENSIONS`               | `1536` _(Must match `0003_document_chunks_and_indexes.sql`)_                                 |
| `GEMINI_API_KEY`                     | Google AI Studio production key                                                              |

### C. Background Worker (`apps/api` — `dist/worker.js`)

Shares `NODE_ENV=production`, `LOG_LEVEL=info`, `DATABASE_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `STORAGE_*`, `AI_*`/`EMBEDDING_*`, and `GEMINI_API_KEY`, plus:

- `WORKER_CONCURRENCY=1` _(Recommended for 512 MB RAM containers during OCR/PDF processing)_
- `WORKER_POLL_INTERVAL_MS=2500`
- `OCR_ENABLED=true`

---

## 3. Step-by-Step Deployment Procedure

### Step 1: PostgreSQL (`pgvector`) Migration (Neon)

1. Create a Neon PostgreSQL 16 project (region matched close to API/Fly `iad` -> AWS `us-east-1`).
2. Confirm `pgvector` availability and apply migrations `0001`–`0011` from an authorized environment:
   ```bash
   DATABASE_URL="postgres://..." pnpm --filter @virallens/api build
   DATABASE_URL="postgres://..." pnpm db:migrate:prod
   DATABASE_URL="postgres://..." pnpm db:status:prod
   ```
3. Verify `11` applied migrations, `0` pending, and `document_chunks.embedding` column type `vector(1536)`.

### Step 2: Backblaze B2 Private Bucket Hardening

1. Create a dedicated **Private** B2 bucket (`virallens-prod-private`, All Public Access disabled).
2. Create an Application Key restricted strictly to that bucket with `readFiles`, `writeFiles`, `deleteFiles`, `listBuckets` (no admin account keys).
3. Configure B2 Lifecycle Rule to auto-abort incomplete multipart uploads after `1` day.

### Step 3: Deploy Express API & Independent Background Worker

Choose one approved container host (`fly.api.toml` + `fly.worker.toml` OR `render.yaml`):

- **Fly.io:**
  ```bash
  fly launch --config fly.api.toml --no-deploy
  fly secrets set -c fly.api.toml DATABASE_URL=... CORS_ORIGIN=https://virallense.vercel.app NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_... CLERK_SECRET_KEY=sk_live_... STORAGE_ENDPOINT=... STORAGE_REGION=us-east-005 STORAGE_BUCKET=... STORAGE_ACCESS_KEY_ID=... STORAGE_SECRET_ACCESS_KEY=... GEMINI_API_KEY=...
  fly deploy --config fly.api.toml

  fly launch --config fly.worker.toml --no-deploy
  fly secrets set -c fly.worker.toml DATABASE_URL=... NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_... CLERK_SECRET_KEY=sk_live_... STORAGE_ENDPOINT=... STORAGE_REGION=us-east-005 STORAGE_BUCKET=... STORAGE_ACCESS_KEY_ID=... STORAGE_SECRET_ACCESS_KEY=... GEMINI_API_KEY=...
  fly deploy --config fly.worker.toml
  ```
- Verify live API endpoints: `GET https://<api-host>/health` (`200 ok`) and `GET https://<api-host>/ready` (`200 ok`, `postgres: "up"`, `pgvector: "up"`).

### Step 4: Deploy Frontend (`apps/web`) on Vercel

1. Link `SagarTalikoti/Virallens-Chat-With-Your-Documents.` with **Root Directory** = `apps/web` (uses `apps/web/vercel.json`).
2. Add Production environment variables (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL`).
3. Deploy production build to `https://virallense.vercel.app`.

### Step 5: Configure Clerk Production Instance

1. In Clerk Production Dashboard:
   - Configure domain proxy URL: `https://virallense.vercel.app/__clerk` _(Do **not** configure DNS records on `vercel.app`; `apps/web/src/middleware.ts` already includes `'/__clerk/:path*'`)._
   - Enable Email/Password + Email Verification Code (OTP); **do not** enable SMS/phone auth.
   - Configure Google OAuth (and LinkedIn OAuth if enabled) with Clerk production callback URLs.
   - _(Optional)_ Add Webhook endpoint `https://<api-host>/api/webhooks/clerk` (`user.created`, `user.updated`, `user.deleted`) and copy signing secret to `CLERK_WEBHOOK_SECRET`.

---

## 4. Rollback & Recovery Procedures

- **Frontend Rollback (Vercel):** Run `vercel rollback <previous-deployment-url>` or instant Promote of prior Production deployment in Vercel Dashboard. Note rollback disables auto-assignment until re-promoted.
- **API / Worker Rollback:** Redeploy prior immutable container digest/release (`fly releases rollback` / Render Rollback). Forward-only SQL migrations (`0001`–`0011`) should remain backwards-compatible during rollback; avoid destructive column drops in future migrations until code stops reading them.
- **Stuck Jobs After Worker Crash:** On boot, `worker.ts` automatically executes `worker.recoverStaleJobs(300)` and `deletionWorker.recoverStaleJobs(300)` to requeue orphaned `processing` jobs whose `locked_at` exceeded `300s`.

---

## 5. Production Smoke Test Plan (18 Checks — Execute After Cloud Provisioning)

| #     | Check                                                                                                            | Status                                 |
| :---- | :--------------------------------------------------------------------------------------------------------------- | :------------------------------------- |
| 1–6   | Frontend loads; register, sign-in, Google OAuth, LinkedIn OAuth (if enabled), Email OTP                          | **Pending approval / Not tested live** |
| 7–9   | Authenticated API `/api/auth/me`, document upload, private B2 object stored (non-public HTTP 403/401 direct)     | **Pending approval / Not tested live** |
| 10–13 | Worker claims job, multi-format extraction + Gemini embeddings (`1536`d) complete, status transitions to `ready` | **Pending approval / Not tested live** |
| 14–16 | Grounded chat answers + citations click to exact page + User B cross-tenant isolation (`404`)                    | **Pending approval / Not tested live** |
| 17–18 | Atomic v2 document replacement + durable deletion removes B2 object & searchability                              | **Pending approval / Not tested live** |
