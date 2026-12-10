# Next.js App Router Patterns Reference

## Server vs. Client Decision Rule

| Needs                                                              | Component Type          | Examples in ViralLens                                         |
| :----------------------------------------------------------------- | :---------------------- | :------------------------------------------------------------ |
| Fetch user session, initial document list, page shell              | Server Component        | `app/documents/page.tsx`, `app/layout.tsx`                    |
| File dropzone, upload progress, chat input, citation drawer toggle | Client Component (leaf) | `components/upload-dropzone.tsx`, `components/chat-panel.tsx` |

## Required Route Files

```text
app/(dashboard)/documents/
├── page.tsx       # Server Component: fetches initial list or passes authenticated context
├── loading.tsx    # Skeleton matching table/list geometry (no layout shift)
├── error.tsx      # 'use client' boundary with error message + reset() button
└── not-found.tsx  # Rendered via notFound() when a document ID does not exist/belong to user
```

## Safe Typed API Fetching

- Validate non-OK responses before parsing JSON; surface structured API error messages (`error.message`) to UI state.
- Parse JSON payloads with Zod at the boundary (`Schema.safeParse(data)`) so unexpected backend changes fail loudly in development and safely in production.
- Use `AbortController` inside client effects or streaming chat requests to cancel stale requests on unmount or query change.

## Serialization & Caching Guardrails

- Props passed from Server Components to Client Components must be plain JSON-serializable values (convert `Date` to ISO strings; never pass class instances or functions).
- For authenticated ViralLens views, ensure dynamic rendering (`export const dynamic = 'force-dynamic'` or `cookies()`/`headers()` access + `cache: 'no-store'`) so one user's data is never served from a shared route cache to another user.
