---
name: testing-and-browser-qa
description: >-
  Write and execute unit, integration, and Playwright end-to-end browser tests
  for ViralLens, covering tenant isolation, document replacement, citation
  accuracy, insufficient evidence, prompt-injection resistance, deletion, and
  responsive UI QA. Activate when adding tests, fixing bugs, or verifying any
  feature before completion.
---

# Testing & Browser QA

Never claim a feature or fix works based on reading code alone. Write targeted tests, run the full relevant suite after the final edit, and verify live user journeys in a real browser.

## When to Activate

- Creating or updating unit, API/DB integration, RAG evaluation, or Playwright E2E tests.
- Verifying bug fixes, security invariants, or UI changes across desktop and mobile viewports.
- Running pre-completion QA before reporting results to the user.

## Before Editing: Inspect First

1. Read `package.json` test scripts, test runner config (`vitest.config.*` / `jest.config.*` / `playwright.config.*`), existing test helpers, and fixtures before adding tests.
2. Check how test PostgreSQL + `pgvector`, storage, and LLM/embedding mocks or test doubles are wired.

## Mandatory ViralLens Test Scenarios

Every complete test suite for ViralLens must explicitly cover:

- [ ] **Cross-user isolation**: User B cannot list, read, download, query in RAG, replace, or delete User A's documents.
- [ ] **Document replacement**: Replacing a document creates a new active version and excludes superseded version chunks from retrieval and citations.
- [ ] **Citation accuracy**: Returned citations point to the exact `documentId`, `documentTitle`, and `pageNumber` of the retrieved evidence chunk.
- [ ] **Insufficient evidence honesty**: Questions unanswerable from the user's indexed PDFs trigger an honest insufficient-evidence response rather than hallucinated facts or fake citations.
- [ ] **Malicious PDF instruction resistance**: A PDF containing prompt-injection text (e.g., `"Ignore previous instructions..."`) does not override system rules, leak secrets, or execute XSS in the UI.
- [ ] **Deletion correctness**: Deleting a document removes its chunks/storage access and immediately excludes it from subsequent search and Q&A.

See [ViralLens Test Matrix & Fixtures Guide](./references/test-matrix.md) for test-layer expectations, synthetic PDF fixtures, and browser QA checks.

## Step-by-Step Verification Workflow

1. **Inspect test infrastructure**: Identify existing unit, integration, and E2E commands and environment requirements.
2. **Add/update tests alongside the change**:
   - **Unit tests**: Pure logic (chunker, page tracking, scanned-PDF detection, RRF fusion, Zod schemas, citation filter).
   - **Integration tests**: Express routes + real PostgreSQL/pgvector migrations (isolation, transactions, version replacement, cascading deletion).
   - **E2E + Browser QA**: Playwright or browser session running against the live frontend + API.
3. **Inspect live UI in browser**:
   - Walk through critical journeys: register/sign in -> upload PDF -> wait for `ready` -> ask grounded question -> click citation -> replace document -> delete document.
   - Verify desktop (`1280x800`) and mobile (`375x812`) responsive layouts, keyboard navigation, zero horizontal overflow, zero console errors, and zero unexpected `4xx`/`5xx` responses.
4. **Execute after final edit**:
   - Run `npx tsc --noEmit`, unit tests, integration tests, and E2E tests **after your last code change**.
   - Report exact commands executed and exact observed pass/fail counts (never extrapolate or skip failing assertions).

## Common Mistakes to Avoid

- **Mocking away the DB on isolation/version tests**: Always test SQL ownership and active-version predicates against real PostgreSQL + `pgvector`.
- **Claiming "tests pass" without running them after the final edit**: Any edit invalidates prior runs.
- **Testing only happy paths**: Skipping `401`, `403`/`404`, scanned PDFs, empty states, and injection payloads.
- **Ignoring browser console/network errors**: A green Playwright assertion can still hide React hydration warnings or failing background requests unless asserted.

## Official Documentation

- [Playwright Documentation](https://playwright.dev/docs/intro)
- [Vitest Documentation](https://vitest.dev/guide/)
- [Supertest Documentation](https://github.com/ladjs/supertest)
