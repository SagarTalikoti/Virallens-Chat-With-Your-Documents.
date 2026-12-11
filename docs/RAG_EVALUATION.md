# ViralLens — RAG Pipeline & Accuracy Evaluation Report

- **Branch:** `stage12-qa-security`
- **Retrieval Architecture:** PostgreSQL `pgvector` cosine similarity (`<=>`, HNSW `ef_search = 100`) + PostgreSQL `tsvector` full-text search (`websearch_to_tsquery` + sanitized OR `to_tsquery` fallback) fused via Reciprocal Rank Fusion (`rrfK = 60`), rescored by `HeuristicLexicalReranker`, deduplicated via SHA-256 content hash and >=90% token overlap on the same version/page, and gated by `selectEvidence()`.
- **Active Provider Config Observed in `.env`:** `AI_PROVIDER=gemini` (`LLM_MODEL=gemini-2.5-flash`), `EMBEDDING_PROVIDER=gemini` (`EMBEDDING_MODEL=gemini-embedding-001`), `EMBEDDING_DIMENSIONS=1536` (matching `document_chunks.embedding vector(1536)`).

---

## 1. What Was Evaluated & Verified (`Passed` vs `Blocked` / `Not tested`)

### Verified via Unit & Security Suites (`Passed` after Stage 12 fixes)

| Evaluation Area                                     | Test Suite                                       | Result             | Observed Findings                                                                                                                                                                                                                                  |
| :-------------------------------------------------- | :----------------------------------------------- | :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Query Normalization & Anchor Extraction**         | `retrieval.test.ts`                              | **Passed** (`4/4`) | Preserves uppercase acronyms, numbers/years (`2026`, `2029`), and hyphenated/underscored SKUs (`SKU-88412`) while stripping stopwords.                                                                                                             |
| **Deduplication & Reranking**                       | `retrieval.test.ts`                              | **Passed**         | Exact hash duplicates and >=90% token-overlapping chunks on the same page/version are collapsed cleanly.                                                                                                                                           |
| **Multi-Signal Insufficient Evidence Gate**         | `retrieval.test.ts`, `rag.security.test.ts`      | **Passed**         | Rejects missing critical rare anchors (`MarsCorp`, `2029` when docs discuss `2026`) and weak semantic/lexical candidates _before_ calling the LLM.                                                                                                 |
| **Hallucinated Citation Rejection**                 | `rag.security.test.ts`                           | **Passed**         | Drops fabricated LLM citation handles (`[E99]`, `[E42]`) and fails closed to `INSUFFICIENT_EVIDENCE_MESSAGE` when 0 valid citations survive verification.                                                                                          |
| **Prompt Injection Defense (User + Doc + History)** | `llm-and-prompt.test.ts`, `rag.security.test.ts` | **Passed**         | Neutralizes `<\|im_start\|>`/`<\|im_end\|>` before XML bracket escaping (`&lt;`/`&gt;`), flags injection attempts across chunks, user queries, and multi-turn history (`promptInjectionSignalsDetected = true`), and keeps cited grounding intact. |
| **Format Chunk Provenance & OCR Inputs**            | `chunker.service.test.ts`, `extractors.test.ts`  | **Passed**         | Preserves PDF `pageNumber`, table headers/rows (`                                                                                                                                                                                                  | ... | `), PPTX `slideNumber`, code line ranges, ODT nested lists, ODS 50-row slices, and scanned PDF/image OCR text. |

### Blocked / Not Tested in This Audit Session

| Evaluation Area                                      | Suite / Target                                                                       | Status         | Reason & Repro                                                                                                                                                                                                                                                                                                                          |
| :--------------------------------------------------- | :----------------------------------------------------------------------------------- | :------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **End-to-End DB Hybrid Retrieval & RRF Benchmark**   | `rag.evaluation.test.ts`, `rag.integration.test.ts`, `citations.integration.test.ts` | **Blocked**    | Requires live PostgreSQL + `pgvector` container (`RUN_DB_TESTS=1 pnpm test`). Local Windows Docker Desktop daemon was offline (`//./pipe/dockerDesktopLinuxEngine` absent). Corpus covers clear single-chunk tables, multi-chunk synthesis, unanswerable queries, conflicting claims, version isolation, and prompt-injection payloads. |
| **Live Hosted Gemini Answer & Embedding Evaluation** | `RUN_LIVE_LLM_TESTS=1`, `RUN_LIVE_EMBEDDING_TESTS=1`                                 | **Not tested** | Live hosted Gemini `gemini-2.5-flash` / `gemini-embedding-001` generation accuracy and latency on multi-doc user queries were not benchmarked live in this offline audit.                                                                                                                                                               |

---

## 2. RAG Pipeline Security & Grounding Guarantees Observed

1. **Strict Tenant & Active-Version Filtering (`retrieval.repo.ts`):**
   - Every vector and full-text query filters `dc.user_id = $1`, `dv.is_active = true`, `dv.processing_stage = 'ready'`, `dv.embedding_status = 'succeeded'`, `dc.embedding_status = 'completed'`, and `d.deleted_at IS NULL`.
2. **Pre-LLM Evidence Sufficiency Gate (`evidence-selector.ts`):**
   - Evaluates candidate semantic floor (`minVectorSimilarity`), lexical coverage (`>= 0.34`), dual-branch consensus, and rare-anchor presence rather than blindly forwarding low-confidence chunks to the LLM.
3. **Post-LLM Citation Binding (`rag.service.ts` & `citations.repo.ts`):**
   - LLM only references ephemeral handles (`E1`, `E2`, ...); backend maps each valid handle back to the exact retrieved PostgreSQL `chunkId`, `documentId`, `versionId`, `pageNumber`, `sourceLocation`, and DB-verified excerpt.
   - `/api/citations/:id` and `/api/citations/verify` enforce authenticated `user_id` ownership and return explicit `isDeletedDocument` / `isActiveVersion` status notes for superseded historical versions.
4. **Deleted Scoped-Conversation Safety (`deletion.repo.ts`):**
   - Stage 12 fix deletes multi-document scoped conversations (`document_id IS NULL`) when their last remaining `selected_document_ids` entry is deleted so follow-up turns never fall back to searching unrelated library documents.
