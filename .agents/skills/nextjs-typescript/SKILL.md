---
name: nextjs-typescript
description: >-
  Implement Next.js App Router pages, layouts, server/client component boundaries,
  data fetching, and strict TypeScript modules for ViralLens. Activate when building
  or modifying Next.js routes, Server Components, Client Components, route handlers,
  loading/error boundaries, or frontend TypeScript types.
---

# Next.js App Router & Strict TypeScript

Keep rendering fast, data fetching predictable, and client bundles minimal by defaulting to React Server Components and strict TypeScript.

## When to Activate

- Adding or editing files under `app/`, `src/app/`, `components/`, or `lib/` in the Next.js frontend.
- Defining Server Component vs. Client Component boundaries (`'use client'`).
- Implementing `loading.tsx`, `error.tsx`, `not-found.tsx`, forms, or typed API client calls.

## Before Editing: Inspect First

1. Inspect `tsconfig.json` (confirm `strict: true`), `next.config.*`, `package.json` (Next.js & React versions), and existing `app/` routes before writing code.
2. Read existing API client helpers, auth session helpers, and shared TypeScript interfaces so new routes follow established patterns.

## Project Standards & Checklist

- [ ] **Server Components by default**: Only add `'use client'` when a component requires React hooks (`useState`, `useEffect`, `useRef`), browser APIs, or DOM event handlers.
- [ ] **Push `'use client'` to the leaves**: Keep layouts and data-loading wrappers as Server Components; pass serializable props down to small interactive islands.
- [ ] **Mandatory segment states**: Every data-backed route provides `loading.tsx` (matching layout skeleton), `error.tsx` (`'use client'` with a working retry/reset button), `not-found.tsx` where applicable, and an explicit empty state in the UI.
- [ ] **Strict TypeScript**: `strict: true`, zero `any`, zero unsafe `as` casts on external API responses. Parse external/API JSON through Zod schemas or strict type guards.
- [ ] **Private data caching**: Never unintentionally cache user-specific or mutable document/chat data (`cache: 'no-store'` or dynamic server rendering for authenticated views).
- [ ] **Explicit server/client separation**: Never import server-only secrets, DB clients, or Node-only APIs into Client Components.

See [Next.js App Router Patterns](./references/app-router-patterns.md) for boundary patterns, Zod API parsing, and common pitfalls.

## Step-by-Step Implementation Workflow

1. **Inspect existing route tree and `tsconfig.json`**: Verify Next.js version, App Router folder conventions, and TypeScript compiler options.
2. **Design the data & component boundary**:
   - Identify what data loads on the server vs. what mutates/streams on the client (e.g., PDF upload progress, interactive Q&A stream).
   - Define shared request/response types and Zod schemas.
3. **Implement route states**:
   - Create/update `page.tsx` (Server Component when feasible).
   - Add or verify `loading.tsx`, `error.tsx`, and empty-state rendering.
4. **Wire typed client interactions**:
   - Handle pending/submitting, success, validation error, and network error states cleanly without optimistic lies on critical actions like upload or delete.
5. **Verify**:
   - Run `npx tsc --noEmit`.
   - Run ESLint / Next.js lint and `npm run build` (or project equivalent) to confirm zero type, lint, or Server/Client serialization errors.

## Common Mistakes to Avoid

- **Top-level `'use client'`**: Marking an entire `page.tsx` or `layout.tsx` as `'use client'` defeats Server Components and bloats the JS bundle.
- **Unchecked `response.json()`**: Casting `await res.json() as MyType` hides API contract drift; validate shape with Zod and handle non-2xx responses explicitly.
- **Missing error/empty states**: Rendering an empty white screen or crashing with an unhandled promise rejection when the API returns `401`, `404`, `500`, or `[]`.
- **Leaking env vars**: Prefixing private secrets with `NEXT_PUBLIC_` or reading non-public env vars inside `'use client'` modules.

## Official Documentation

- [Next.js App Router Documentation](https://nextjs.org/docs/app)
- [Next.js Server and Client Components](https://nextjs.org/docs/app/building-your-application/rendering/composition-patterns)
- [Next.js Error Handling & Loading UI](https://nextjs.org/docs/app/building-your-application/routing/error-handling)
- [TypeScript Handbook — Strictness](https://www.typescriptlang.org/tsconfig#strict)
