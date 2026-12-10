# ViralLens Code Review Rubric

## Severity Definitions

| Severity     | Meaning                                                                                                                         | Merge / Sign-Off Gate                     |
| :----------- | :------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------- |
| **Critical** | Tenant data leak, auth bypass, secret exposure, arbitrary file read/write, data corruption, broken core flow                    | Block until fixed and re-tested           |
| **High**     | Missing active-version filter, hallucinated/unverified citations, missing validation, swallowed errors, missing mandatory tests | Block until fixed                         |
| **Medium**   | Duplicated logic, N+1 DB queries, oversized client component, missing `loading.tsx`/`error.tsx`, accessibility issue            | Fix before merge unless explicitly waived |
| **Low**      | Naming clarity, minor formatting, non-blocking refactoring opportunity                                                          | Optional / quick cleanup                  |

## ViralLens Red Flags Checklist

- **Frontend / Next.js**:
  - `'use client'` placed at layout/page root without need.
  - Non-functional UI controls, generic gradients, non-Lucide icons, missing `aria-label` on icon buttons.
  - Unvalidated `res.json() as Foo` casts.
- **Express / Security**:
  - `userId` accepted from `req.body` or `req.query`.
  - Missing Zod validation or missing rate limiting on upload/auth/chat.
  - Stack traces returned in `500` responses.
- **Postgres / RAG / PDF**:
  - Any `document_chunks` query missing `user_id` or `is_active = true` or `deleted_at IS NULL`.
  - PDF extraction concatenating pages and losing `page_number`.
  - Scanned PDFs marked `ready` with 0 chunks.
  - LLM output allowed to fabricate citation titles or page numbers without server-side chunk ID verification.
- **Testing**:
  - New behavior without unit/integration/E2E coverage, or tests not re-run after final edits.
