---
name: deployment-and-devops
description: >-
  Configure production builds, startup environment validation, database
  migrations, health checks, structured logging, background job reliability, and
  deployment documentation for ViralLens. Activate when setting up Docker, CI/CD,
  env schemas, health/readiness endpoints, workers, or deployment runbooks.
---

# Deployment & DevOps Engineering

Make ViralLens reproducible, observable, and safe to deploy—with fail-fast configuration, idempotent migrations, real readiness checks, and reliable PDF background processing.

## When to Activate

- Creating or updating `Dockerfile`s, `docker-compose.yml`, CI workflows, `.env.example`, or deployment manifests.
- Implementing startup environment variable validation, `/health` endpoints, graceful shutdown, or worker retry/recovery logic.
- Writing or updating deployment runbooks and operational documentation.

## Before Editing: Inspect First

1. Read existing `package.json` scripts, `Dockerfile`s, `.env.example`, database migration scripts, server entrypoint, and worker processes before changing ops config.
2. Check how frontend (`NEXT_PUBLIC_*`) and backend runtime variables are injected in target environments.

## Project Standards & Checklist

- [ ] **Fail-fast env validation**: Parse and validate all required env vars at process startup using Zod (`DATABASE_URL`, `JWT_SECRET`, `EMBEDDING_API_KEY`, `STORAGE_*`, `CORS_ORIGIN`, port/limits). Exit non-zero with clear missing-key errors—never start with unsafe defaults.
- [ ] **Safe `.env.example`**: Document every env var with realistic placeholder/default guidance and zero real secrets. Ensure `.env*` (except `.env.example`) is gitignored.
- [ ] **Deterministic migrations**: Run versioned SQL migrations as an explicit pre-start / release step (not hidden inside concurrent web request handlers).
- [ ] **Liveness vs. readiness probes**:
  - `GET /health/live`: Fast process check returning `200`.
  - `GET /health/ready`: Verifies PostgreSQL connectivity (`SELECT 1`), `vector` extension presence, and critical storage/queue readiness; returns `503` if unhealthy.
- [ ] **Reliable background processing**: PDF ingestion jobs must handle retries with bounded backoff, idempotent state transitions, per-job timeouts, startup recovery for stuck `processing` jobs after crashes, and explicit `failed` status persistence.
- [ ] **Graceful shutdown**: Handle `SIGTERM` and `SIGINT` to stop accepting new HTTP requests, drain in-flight jobs/requests within timeout, and close PostgreSQL pools cleanly.
- [ ] **Production containers & logging**: Multi-stage Docker builds, non-root runtime user, structured JSON logs to `stdout`/`stderr`, and up-to-date deployment documentation.

See [Production & Operations Reference](./references/production-checklist.md) for env schema, health endpoints, Docker patterns, and runbook structure.

## Step-by-Step Implementation Workflow

1. **Inspect existing build & runtime config**: Check `Dockerfile`, compose files, start scripts, env loaders, and worker setup.
2. **Harden configuration & entrypoints**:
   - Add startup Zod env validation and `.env.example` parity.
   - Implement `/health/live`, `/health/ready`, and `SIGTERM`/`SIGINT` cleanup.
   - Ensure background ingestion handles crash recovery and failure states cleanly.
3. **Update deployment documentation**: Document exact build, migration, env var, and verification commands matching the repo.
4. **Verify**:
   - Run production builds (`npm run build` / `tsc --noEmit`), test env validation failure on missing vars, run migrations against Postgres + `pgvector`, and probe `/health/live` and `/health/ready`.

## Common Mistakes to Avoid

- **Mixing build-time vs. runtime Next.js vars**: Baking `NEXT_PUBLIC_API_URL` incorrectly or leaking server secrets into client bundles.
- **Shallow `/health` returning `200` unconditionally**: Masks broken PostgreSQL connections or missing `pgvector` extension during deploy.
- **Unbounded in-process async jobs with no recovery**: If the API restarts mid-PDF-parse, documents stay stuck in `processing` forever.
- **Stale deployment docs**: Documenting commands or env variable names that do not match actual code.

## Official Documentation

- [Next.js Deploying & Production Checklist](https://nextjs.org/docs/app/building-your-application/deploying)
- [Docker Multi-Stage Builds](https://docs.docker.com/build/building/multi-stage/)
- [Node.js Signal Events (`SIGTERM`)](https://nodejs.org/api/process.html#signal-events)
