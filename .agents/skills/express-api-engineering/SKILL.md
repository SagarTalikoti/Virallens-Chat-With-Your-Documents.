---
name: express-api-engineering
description: >-
  Build modular, type-safe Express.js REST APIs with Zod validation, authentication
  middleware, centralized error handling, structured logging, and strict service
  boundaries. Activate when creating or modifying Express routes, middleware,
  controllers, services, or API error/logging configuration.
---

# Express API Engineering

Keep Express endpoints thin, validated, authenticated, and observable, with business logic isolated in testable services.

## When to Activate

- Creating or updating Express routers, route handlers, middleware, or service classes.
- Adding request validation, error handling, request correlation IDs, or structured logging.
- Wiring file uploads, streaming endpoints, or health/readiness routes in the backend.

## Before Editing: Inspect First

1. Read `app.ts`/`server.ts`, `tsconfig.json`, existing middleware (auth, error handler, logger), and neighboring route/service modules before writing new endpoints.
2. Check how Express errors are forwarded (`express-async-errors`, Express 5 native async handling, or explicit `next(err)` wrapper) and reuse the project's existing error classes and response envelope.

## Project Standards & Checklist

- [ ] **Layered boundaries**: `routes` (HTTP wiring + middleware) -> `controllers/handlers` (parse validated input, call service, format HTTP response) -> `services` (business rules) -> `repositories` (SQL/storage access). Never write SQL directly inside route files.
- [ ] **Input validation**: Validate `req.body`, `req.params`, and `req.query` with Zod before business logic runs; return `400`/`422` with safe field errors.
- [ ] **Auth middleware first**: Every non-public route requires auth middleware attaching a verified `req.user` (`{ id, email }`) derived from the token/session—never trust `userId` from body or query params.
- [ ] **Centralized error handling**: Map typed domain errors (`NotFoundError`, `ForbiddenError`, `ValidationError`, `ConflictError`) in one error middleware. Never leak stack traces, SQL errors, or internal paths in production responses.
- [ ] **Structured logging**: Log JSON with `requestId`, `method`, `path`, `statusCode`, `durationMs`, and `userId` (when authenticated). Redact tokens, passwords, and raw document bodies.
- [ ] **Strict TypeScript**: Augment `Express.Request` cleanly in `.d.ts`, keep `strict: true`, and avoid `any` in handlers or service signatures.

See [Express Architecture & Middleware Reference](./references/express-architecture.md) for the standard folder layout, error envelope, and validation pattern.

## Step-by-Step Implementation Workflow

1. **Inspect existing API modules**: Check router registration, middleware order, error classes, and logger setup.
2. **Define contract & Zod schemas**: Specify `params`, `query`, `body`, and typed response DTOs.
3. **Implement service & repository**: Keep DB transactions and external API calls inside services/repositories so unit tests can mock boundaries cleanly.
4. **Wire route & middleware**: Attach `requireAuth`, `validateRequest(...)`, rate limiter (where needed), and async error forwarding.
5. **Verify**:
   - Run `npx tsc --noEmit`.
   - Execute API unit and integration tests (Supertest against real Express app) verifying `2xx`, `400`, `401`, `403`, and `404` paths.

## Common Mistakes to Avoid

- **Swallowed async errors**: In Express 4 without a wrapper or `next(err)`, an async rejection hangs the request or crashes the process.
- **Fat route handlers**: Mixing multipart parsing, SQL queries, OpenAI calls, and response formatting in one route handler makes testing and reuse impossible.
- **Wrong middleware order**: Registering the error handler *before* routes, or logging after `res.json` without capturing `finish` status/duration.
- **Silent partial failures**: Returning `200 OK` when downstream storage or indexing failed without recording status or rolling back.

## Official Documentation

- [Express.js Routing & Error Handling](https://expressjs.com/en/guide/error-handling.html)
- [Zod Validation Documentation](https://zod.dev/)
- [Pino Structured Logging](https://getpino.io/)
