---
name: code-review
description: >-
  Review meaningful code changes in ViralLens across correctness, security,
  maintainability, performance, accessibility, and assignment compliance.
  Activate when reviewing a PR, inspecting a diff before completion, auditing
  an existing module, or checking readiness before final sign-off.
---

# ViralLens Code Review

Act as a strict senior reviewer: inspect actual diffs and full surrounding files, execute verification commands, and report concrete, evidence-backed findings ordered by severity.

## When to Activate

- Reviewing a branch, pull request, or staged/unstaged `git diff`.
- Performing a final quality, security, and compliance check after implementing a feature or bug fix.
- Auditing existing ViralLens modules for regressions or missing requirements.

## Before Reviewing: Inspect First

1. Run `git status` and `git diff` (or inspect target files directly) to see every modified and newly added file.
2. Read the full context around each changed function—not just diff hunks—so hidden coupling, missing ownership checks, or unhandled error paths are visible.

## Six-Pillar Review Checklist

- [ ] **Correctness**: Edge cases handled (empty states, nullables, scanned PDFs, version replacement, transactional rollbacks, race conditions).
- [ ] **Security**: Auth required (`401`), `user_id` ownership enforced in every query/storage access (`403`/`404`), Zod input validation, private storage, no secret leaks, prompt-injection delimiters & server-verified citations, complete deletion.
- [ ] **Maintainability & Strict TypeScript**: `strict: true`, no `any`, no duplicated business logic, clean Express layer boundaries (`route -> service -> repo`), Server Components by default in Next.js.
- [ ] **Performance**: Appropriate DB/pgvector indexes, bounded upload/PDF streaming, no N+1 queries, no oversized `'use client'` bundles or unnecessary re-renders.
- [ ] **Accessibility & Design**: ViralLens white/slate/blue/Inter/Lucide design system, semantic HTML, keyboard focus, `aria-label`s, WCAG AA contrast, zero dead controls.
- [ ] **Assignment & Verification Compliance**: Every acceptance criterion satisfied; typecheck, lint, unit/integration/E2E tests actually executed after the final edit with observed results.

See [ViralLens Review Rubric](./references/review-rubric.md) for severity definitions and module-specific red flags.

## Step-by-Step Review Workflow

1. **Gather scope**: Inspect `git diff`, changed files, migrations, and test files.
2. **Audit against the 6 pillars**: Check every cross-cutting invariant (`user_id` scoping, `is_active = true`, Zod validation, error handling, tests).
3. **Run verification commands**: Execute `tsc --noEmit`, linters, builds, and test suites directly; never trust unverified claims of passing tests.
4. **Report structured findings**:
   - Group findings by severity: **Critical** (security/data loss/broken core flow), **High** (bug/missing requirement/untested critical path), **Medium** (maintainability/perf/a11y), **Low** (minor polish).
   - Include exact file path, line numbers, impact, and concrete fix for each finding.
   - Explicitly state what checks ran, what passed/failed, and any gaps not verified.

## Common Mistakes to Avoid

- **Rubber-stamping**: Saying "looks good" after skimming diffs without running typecheck or tests.
- **Missing tenant/version checks in new queries**: Focusing on SQL syntax while overlooking missing `AND user_id = $1 AND dv.is_active = true`.
- **Vague feedback**: Writing "improve error handling" instead of pointing to the exact unguarded `await` or missing `error.tsx`.

## Official Documentation

- [OWASP Code Review Guide](https://owasp.org/www-project-code-review-guide/)
- [TypeScript Compiler Options](https://www.typescriptlang.org/tsconfig)
