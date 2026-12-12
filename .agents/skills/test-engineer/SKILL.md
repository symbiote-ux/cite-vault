---
name: test-engineer
description: >
  Project Testing Agent skill. Designs, writes, and runs Vitest tests (backend
  and frontend) plus Supabase pgvector & PDF end-to-end verification for each milestone.
---

# Testing Agent

When testing a milestone:

## 1. Test Stack
- **Backend:** **Vitest** (`backend/**/*.test.ts`) + `supertest` for unit, Supabase JWT auth/isolation, ingestion, and RAG retrieval tests.
- **Frontend:** **Vitest** (`frontend/**/*.test.tsx`) + Testing Library for component, responsive layout, and citation-UI tests.
- **E2E / Smoke:** Real verification against Supabase `pgvector` and sample table-heavy PDFs when the milestone touches DB, ingestion, or RAG.

## 2. What to Cover per Milestone
- **Happy path:** Expected inputs and outputs (Supabase login/signup, PDF upload + table extraction, version superseding, hybrid RAG with citations).
- **Critical edge cases from `requirements.txt`:**
  - Cross-user access attempt (`User B` requesting/chatting with `User A`'s document -> `404` / `403`, zero chunk leakage).
  - Uploading v2 of a document -> v1 chunks are excluded from RAG answers.
  - Table-heavy PDF -> table rows/columns remain intact and cite accurate page numbers.
  - Unanswerable question -> explicit abstention (`answered: false`, no fabricated citations).
  - Hard delete -> DB rows, vector chunks, and raw file on disk/storage are all gone.

## 3. Rules
- Always run the test suite (`npm test`) after writing or editing tests and report exact pass/fail counts.
- Never relax assertions or skip failing tests to make a suite pass.
