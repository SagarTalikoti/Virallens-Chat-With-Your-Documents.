# ViralLens — Stage 13 Deployment Status Report

- **Date:** 2026-12-11
- **Branch:** `stage12-qa-security`
- **Status Legend:** `Completed` | `Failed` | `Blocked` | `Pending approval` | `Not implemented`

---

## 1. Component & Readiness Matrix

| Area                                                     | Status               | Evidence & Notes                                                                                                                                                                                                                                                              |
| :------------------------------------------------------- | :------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Repo Deployment Configs & Dockerfiles**                | **Completed**        | Added `docker/Dockerfile.api`, `docker/Dockerfile.worker`, `.dockerignore`, `apps/web/vercel.json`, `render.yaml`, `fly.api.toml`, `fly.worker.toml`, and `db:migrate:prod` / `db:status:prod` scripts.                                                                       |
| **Health Probes (`/health` & `/ready`)**                 | **Completed**        | Mounted top-level `/ready` and `/` aliases alongside `/health/live` and `/health/ready` in `apps/api/src/app.ts`; verified in `health.test.ts`.                                                                                                                               |
| **CI/CD Workflow (`.github/workflows/ci.yml`)**          | **Completed**        | Configured GitHub Actions workflow running `format:check`, `typecheck`, `lint`, `build`, `db:migrate`, and `RUN_DB_TESTS=1 pnpm test` against `pgvector/pgvector:pg16` + `rustfs` S3 services.                                                                                |
| **Frontend Deployment (Vercel `virallense.vercel.app`)** | **Pending approval** | Vercel plugin signed into team `Sagar's projects` (`team_EZzG8uplIOBu7A9NOiIvvwVd`); confirmed no existing `virallens`/`virallense` project yet. Awaiting branch merge to `main`, production API URL, live Clerk keys, and user approval to create/deploy the Vercel project. |
| **Express API & Worker Deployment**                      | **Pending approval** | Multi-stage Dockerfiles & manifests (`fly.api.toml`, `fly.worker.toml`, `render.yaml`) ready. No local `flyctl` or external PaaS account credentials configured yet, and persistent worker tier (~`$1–$14/mo`) requires user cost approval.                                   |
| **Managed PostgreSQL (`pgvector`)**                      | **Pending approval** | Neon Free tier recommended (`0` Vercel Marketplace DB integrations currently installed). Awaiting provisioning + production `DATABASE_URL` to execute `pnpm db:migrate:prod` (`0001`–`0011`).                                                                                 |
| **Backblaze B2 Private Storage**                         | **Pending approval** | Dev credentials configured in `.env` (`s3.us-east-005.backblazeb2.com`); separate production bucket & bucket-restricted app key pending before live smoke tests.                                                                                                              |
| **Clerk Production Auth**                                | **Pending approval** | Middleware `/__clerk/:path*` proxy verified in repo; live Production keys (`pk_live_...`, `sk_live_...`) and OAuth/OTP dashboard setup pending final `virallense.vercel.app` deployment.                                                                                      |
| **Gemini Production Config**                             | **Pending approval** | `gemini-2.5-flash` and `gemini-embedding-001` (`1536` dims) configured cleanly. Live production quota/billing tier (`Free` vs `Tier-1`) confirmation pending.                                                                                                                 |
| **Production Smoke Tests (18 checks)**                   | **Blocked**          | Blocked until Vercel, Neon Postgres, API, Worker, B2 prod bucket, and Clerk Production are provisioned and reachable over HTTPS.                                                                                                                                              |

---

## 2. Outstanding Issues & Security Risks Before Going Live

1. **Do NOT reuse development credentials:** Production MUST use separate Neon `DATABASE_URL`, Clerk `pk_live_`/`sk_live_`, and bucket-restricted Backblaze B2 production keys.
2. **Gemini Free-Tier Privacy & Quotas:** If using AI Studio free tier (`$0`), user queries/chunks are subject to Google's free-tier data review terms and strict RPM/RPD caps; enable Tier-1 billing for commercial privacy.
3. **Worker Memory Ceiling (`512 MB`):** Keep `WORKER_CONCURRENCY=1` on `512 MB` Fly/Railway/Render instances because concurrent `pdfjs-dist` + `@napi-rs/canvas` + Tesseract OCR can peak at `~300–450 MB`.
4. **In-Memory API Rate Limiting:** Safe for 1 API instance behind TLS proxy (`TRUST_PROXY=1`); requires external Redis store if scaling API horizontally (>1 replica).
5. **Local DB/E2E Re-run Pending Docker Daemon:** Remember to run `RUN_DB_TESTS=1 pnpm test` and `pnpm test:e2e` once Docker Desktop (`pgvector`) or GitHub Actions CI executes.

---

## 3. Monthly Cost Estimate Summary

| Stack Profile                                                    | Estimated Monthly Cost | Breakdown                                                                                                                                                         |
| :--------------------------------------------------------------- | :--------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fly.io + Neon Free + Vercel Hobby + B2 + Clerk Free + Gemini** | **~\$1 – \$5 / mo**    | Vercel Hobby (`$0`), Neon Free (`$0`), B2 <=10GB (`$0`), Clerk <=50k MRU (`$0`), Fly.io 2× 512MB (`~$6.20` - `$5` credit = `~$1.20/mo`), Gemini usage (`~$0–$2`). |
| **Railway Hobby (`$5/mo`) + Neon Free + Vercel Hobby**           | **~\$5 – \$7 / mo**    | Railway Hobby (`$5/mo` baseline), Neon/Vercel/B2/Clerk (`$0`), Gemini usage (`~$0–$2`).                                                                           |
| **Render Starter Managed PaaS + Neon Free + Vercel Hobby**       | **~\$7 – \$14 / mo**   | Render Worker (`$7/mo`) + Render Free Web (`$0`, sleeps 15m) or Starter Web (`$7/mo`).                                                                            |
| **Oracle Cloud Always Free VM + Neon Free + Vercel Hobby**       | **\$0 / mo**           | Self-managed Docker host on ARM VM (`$0` card verification) + all free cloud tiers.                                                                               |
