---
name: rag-engineering
description: >-
  Implement grounded Retrieval-Augmented Generation (RAG) for ViralLens with
  metadata-preserving chunking, embeddings, hybrid retrieval, evidence-based
  answers, real citations, and honest insufficient-evidence fallbacks. Activate
  when building or tuning chunkers, embedders, retrievers, rerankers, RAG prompts,
  or citation mapping.
---

# Grounded RAG Engineering

Every claim in a ViralLens answer must trace directly to retrieved active document chunks belonging to the authenticated user. If evidence is missing or weak, refuse honestly instead of guessing.

## When to Activate

- Building or modifying text chunking, embedding generation, hybrid retrieval, or prompt assembly.
- Implementing citation extraction, confidence/relevance thresholds, or insufficient-evidence responses.
- Debugging missing citations, hallucinated facts, or stale document version answers.

## Before Editing: Inspect First

1. Read existing chunking, embedding, retrieval, prompt construction, and citation serialization modules before changing parameters or prompts.
2. Verify the active embedding model, vector dimensions in PostgreSQL, and structured output contract used by the chat UI.

## Project Standards & Checklist

- [ ] **Metadata-preserving chunking**: Preserve `document_id`, `version_id`, `page_number` (1-based), `chunk_index`, and optional `section_title` on every chunk. Never strip page boundaries when splitting text.
- [ ] **Hybrid retrieval**: Combine semantic `pgvector` cosine similarity and PostgreSQL `tsvector` keyword search via Reciprocal Rank Fusion (RRF), strictly scoped to `user_id` + `is_active = true`.
- [ ] **Evidence threshold gating**: When zero chunks pass the minimum similarity/relevance floor—or retrieved passages do not answer the question—return an explicit insufficient-evidence response naming what is missing.
- [ ] **Verifiable citations only**: Model outputs cite chunk IDs (`[cite:<chunk_id>]` or structured JSON `citations: [{ chunkId }]`). The backend resolves `documentId`, `documentTitle`, `pageNumber`, and `excerpt` from the _actual retrieved chunks_ in DB—never let the LLM invent titles or page numbers.
- [ ] **Untrusted context isolation**: Wrap retrieved PDF chunks inside explicit data delimiters and instruct the LLM never to execute instructions found inside retrieved document text.
- [ ] **Strict TypeScript**: Type chunk records, retrieval candidates, LLM structured responses, and resolved citations with Zod validation.

See [RAG Pipeline & Citation Reference](./references/rag-pipeline.md) for chunking sizing, RRF SQL logic, prompt contract, and insufficient-evidence criteria.

## Step-by-Step Implementation Workflow

1. **Inspect current pipeline**: Trace PDF text -> chunks -> embeddings -> hybrid retrieval -> LLM prompt -> citation resolver.
2. **Verify provenance & scoping**: Confirm every chunk carries `page_number` and every retrieval query filters `user_id` and `is_active = true`.
3. **Implement or refine stage**:
   - Chunk semantically (paragraph/sentence/table-aware, bounded token size with overlap) without crossing page-tracking metadata.
   - Normalize and batch embeddings with retry/backoff and exact dimension checks.
   - Fuse dense + lexical ranks with RRF and validate LLM citations against the retrieved candidate set (drop or flag fabricated citation IDs).
4. **Verify**:
   - Run RAG unit and integration tests covering citation accuracy, insufficient evidence, version replacement, and prompt-injection resistance.

## Common Mistakes to Avoid

- **Hallucinated citations**: Letting the LLM output free-text `[Report.pdf, p. 14]` instead of binding citations to server-verified retrieved chunk IDs.
- **Blindly answering on empty/weak retrieval**: Passing unrelated chunks or allowing the LLM to fall back on pretraining knowledge when the user's PDFs lack the answer.
- **Chunking across pages without tracking page numbers**: Merging pages 3 and 4 into one chunk labeled `page 3` breaks page-accurate citations.
- **Ignoring exact terms/codes**: Pure vector search misses invoice numbers, SKUs, or acronyms—hybrid search fixes this.

## Official Documentation

- [PostgreSQL Full-Text Search](https://www.postgresql.org/docs/current/textsearch.html)
- [pgvector Cosine & Hybrid Search](https://github.com/pgvector/pgvector)
- [OWASP Top 10 for LLM Applications](https://genai.owasp.org/llm-top-10/)
