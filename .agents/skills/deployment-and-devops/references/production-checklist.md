# Production & Operations Reference

## Startup Environment Validation Contract

Validate at entrypoint before binding ports:

- Database: `DATABASE_URL` (valid postgres URL)
- Auth: `JWT_SECRET` (minimum 32 chars in production), `TOKEN_EXPIRES_IN`
- AI / Embeddings: `LLM_API_KEY` / provider keys, embedding model & dimension config
- Storage: `STORAGE_DRIVER` (`local` | `s3`), bucket/path, region/credentials when `s3`
- Limits & Security: `CORS_ORIGIN`, `MAX_UPLOAD_MB`, `MAX_PDF_PAGES`, `NODE_ENV`

## Health Endpoint Contract

```json
// GET /health/ready (200 OK or 503 Service Unavailable)
{
  "status": "ok",
  "checks": {
    "postgres": "up",
    "pgvector": "up"
  },
  "uptimeSeconds": 142
}
```

Do not leak connection strings, hostnames, or stack traces in health check JSON responses.

## Background Job Reliability Checklist

- Mark orphaned `processing` versions older than job TTL back to `failed` (or re-enqueue) on worker startup.
- Use idempotent chunk writes (delete any partial chunks for `version_id` inside the transaction before inserting, or roll back completely on error).
- Bound concurrency for PDF parsing and embedding API calls so large uploads do not starve HTTP traffic or exhaust memory.

## Deployment Runbook Requirements

Every deployment README/doc should accurately list:

1. Prerequisites (Node version, PostgreSQL 16+ with `pgvector`, storage).
2. Required environment variables (matching `.env.example` 1:1).
3. Exact migration command and order (migrate before starting/promoting new app revision).
4. Build and start commands for frontend, API, and worker (if separate).
5. Post-deploy smoke checks (`/health/live`, `/health/ready`, auth + upload + RAG query).
