# Express Architecture & Middleware Reference

## Recommended Module Layout

```text
src/
├── app.ts                    # Express setup: requestId, logger, cors, helmet, routes, errorHandler
├── server.ts                 # Startup env validation, DB readiness, HTTP listen, SIGTERM/SIGINT shutdown
├── middleware/
│   ├── auth.ts               # Verifies JWT/session, sets req.user, fails closed (401)
│   ├── validate.ts           # Zod validation for body, params, query
│   ├── rate-limit.ts         # Endpoint-specific rate limiters
│   └── error-handler.ts      # Maps AppError subclasses to HTTP status + JSON envelope
├── modules/
│   ├── documents/
│   │   ├── documents.routes.ts
│   │   ├── documents.schema.ts
│   │   ├── documents.service.ts
│   │   └── documents.repo.ts
│   └── chat/ ...
└── lib/
    ├── errors.ts             # AppError hierarchy (BadRequest, Unauthorized, Forbidden, NotFound, Conflict)
    └── logger.ts             # Structured logger with redact rules
```

## Standard Error Envelope

Every 4xx/5xx JSON error response should follow one consistent shape:

```json
{
  "error": {
    "code": "DOCUMENT_NOT_FOUND",
    "message": "Document not found.",
    "requestId": "req_01J..."
  }
}
```

- Include `details` only for safe validation issues (`[{ path: "title", message: "Required" }]`).
- On `5xx`, log the full `err` stack internally keyed by `requestId` and return a generic `"Internal server error"` message to the client.

## Validation & Auth Middleware Rules

- Parse and overwrite `req.body`, `req.query`, and `req.params` with Zod-parsed outputs (strip unknown keys via `.strict()` or explicit schemas).
- Never accept `req.body.userId` or `req.query.userId` as proof of ownership; always read `req.user.id` populated by `auth.ts`.
- Apply explicit request timeouts and body size limits (`express.json({ limit: '1mb' })`) globally, allowing multipart streaming only on the upload route.
