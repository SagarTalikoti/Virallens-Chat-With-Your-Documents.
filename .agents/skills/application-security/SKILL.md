---
name: application-security
description: >-
  Enforce ViralLens application security across authentication, authorization,
  tenant isolation, private storage, secrets management, PDF upload validation,
  prompt-injection resistance, rate limiting, and deletion correctness. Activate
  when implementing or auditing auth, permissions, uploads, storage URLs, LLM
  prompts, rate limits, or deletion handlers.
---

# ViralLens Application Security

Protect every tenant boundary, file upload, secret, and LLM interaction with defense-in-depth and fail-closed defaults.

## When to Activate

- Adding or editing authentication, session/JWT verification, or authorization checks.
- Implementing document upload, download/preview, replacement, or deletion endpoints.
- Constructing RAG system prompts, handling untrusted PDF content, or configuring rate limiters and security headers.

## Before Editing: Inspect First

1. Read auth middleware, storage service, upload validation, RAG prompt builder, rate-limit config, and delete handlers before modifying security-sensitive paths.
2. Trace where `userId` comes from on every endpoint (must originate solely from verified auth context).

## Security Standards & Checklist

- [ ] **Fail-closed AuthN/AuthZ**: Reject missing/invalid/expired tokens with `401`. Never fall back to a default/demo user in production. Derive `userId` exclusively from verified session/JWT—never from request body, query, or headers like `X-User-Id`.
- [ ] **Airtight tenant isolation (IDOR prevention)**: Every document read, download, version replace, chat query, and delete filters by `AND user_id = $authUserId`. Return `404` (or `403` consistently without leaking metadata) when a document belongs to another user.
- [ ] **Private storage only**: Store uploaded PDFs in a private bucket/directory outside web root. Serve downloads/previews only through authenticated backend endpoints or short-lived signed URLs after verifying `user_id` ownership.
- [ ] **Secret management**: Validate secrets at startup via Zod; never hardcode fallback secrets (`|| 'dev-secret'`), commit `.env` files, expose secrets via `NEXT_PUBLIC_*`, or log `Authorization` headers / API keys.
- [ ] **Hardened upload validation**: Check authenticated quota, `Content-Length`/size limit, MIME type, `%PDF-` magic bytes, and sanitized storage keys (UUIDs, never raw user filenames in filesystem paths).
- [ ] **Prompt-injection resistance**: Isolate retrieved PDF passages as untrusted data (`<retrieved_sources>`); forbid tool/system-prompt overrides; validate returned citation IDs against the user's retrieved chunk set; sanitize rendered markdown/HTML in the UI against XSS.
- [ ] **Rate limiting**: Apply tiered rate limits on auth (`login`/`register`), PDF uploads, and RAG chat endpoints, plus security headers (`helmet`, strict CORS origins).
- [ ] **Complete deletion correctness**: Deleting a document removes/revokes the object from private storage, deletes DB rows (`documents`, `document_versions`, `document_chunks`, related citations/references as designed), and immediately excludes it from all retrieval queries.

See [ViralLens Security Checklist](./references/security-checklist.md) for verification patterns and attack vectors.

## Step-by-Step Security Workflow

1. **Inspect existing controls**: Map every route, storage call, SQL query, and LLM prompt touched by the change.
2. **Audit trust boundaries**: Identify every untrusted input (HTTP params, PDF filename, extracted PDF text, LLM output).
3. **Implement controls with strict TypeScript**: Validate inputs with Zod, bind SQL parameters, enforce `user_id` ownership in queries, and sanitize outputs.
4. **Verify**:
   - Run automated security tests (cross-user access `401`/`403`/`404`, invalid upload magic bytes, prompt-injection PDF payload, deletion exclusion, rate-limit `429`).

## Common Mistakes to Avoid

- **Trusting `req.body.userId` or client-supplied `documentIds` without ownership check**: Classic IDOR vulnerability.
- **Returning public/predictable storage URLs**: Anyone guessing a URL can read private PDFs.
- **Soft-deleting `documents` without filtering `deleted_at IS NULL` in RAG retrieval**: Deleted documents keep appearing in chat answers.
- **Rendering raw LLM HTML/Markdown unsanitized**: Opens stored/reflected XSS from malicious PDF text.

## Official Documentation

- [OWASP Top 10 Web Application Security Risks](https://owasp.org/www-project-top-ten/)
- [OWASP Top 10 for LLM Applications](https://genai.owasp.org/llm-top-10/)
- [Express Production Security Best Practices](https://expressjs.com/en/advanced/best-practice-security.html)
