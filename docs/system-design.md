# System Design & Implementation Specification

## 1. Business Context & Constraints

- **Goal:** Full-stack, multi-tenant "Chat With Your Documents" web application built from scratch using Retrieval-Augmented Generation (RAG).
- **Hard Constraints:**
  - **Stack:** TypeScript throughout — Next.js + Tailwind CSS frontend, Express backend, **Supabase** (Auth + PostgreSQL + `pgvector`).
  - **Privacy & Isolation:** Strict per-user tenant isolation (`user_id` + Supabase RLS + Express JWT verification); no user can ever access another user's documents, chunks, summaries, or chat history.
  - **Grounded Citations:** Wrong answers are worse than no answer. Every claim must cite its source document, version, page number, and excerpt; insufficient evidence must trigger an explicit abstention.
  - **Document Versioning:** Uploading a newer version of a document must immediately supersede prior versions so retrieval never returns stale answers.
  - **Table-Aware PDF Parsing:** Must handle long PDFs containing complex tables, not just plain prose.
  - **Discovery:** Auto-generate document summaries and starter questions so users can understand unfamiliar documents.
  - **Hard Deletion:** Deleting a document or version must permanently remove raw files, DB metadata, vector embeddings, and chat references.
  - **UI & Design System:** luminous light-mode Craft design system (`#f8f9fa` background, `#ffffff` crisp cards, `#090a0c` deep ink, `#d92b21` signal red accent), `Geist` + `Plus Jakarta Sans` + `Geist Mono` fonts, mobile-first responsiveness.

---

## 2. High-Level Design (HLD)

```text
Frontend (Next.js App Router + Tailwind CSS v4)
   │  ├── 1. Auth (Supabase Auth: signup, login, session JWT)
   │  ├── 2. Health (GET /api/health) ─────────────────────────▶ Express API
   │  ├── 3. Upload (POST /api/documents/upload + Bearer JWT) ──▶ Express API
   │  ├── 4. Poll (GET /api/documents/:id + Bearer JWT) ───────▶ Express API
   │  └── 5. Chat (POST /api/chat/sessions/:id/messages) ──────▶ Express API
   │
   ▼
Express Backend (Single TypeScript Process)
   ├── Middleware Pipeline: helmet ─▶ cors ─▶ auth (Supabase JWT) ─▶ zod validation
   ├── Layered Modules:     routes/ ─▶ services/ (Supabase SDK + Storage)
   ├── Central Error Handler: maps typed domain errors to JSON HTTP responses
   ├── RAG Orchestrator:    embed query ─▶ Supabase pgvector + FTS RRF ─▶ prompt-safe Gemini + citations
   └── In-Process Ingestion Worker (Bounded Concurrency)
          └── Validate & Store Raw File
              ──▶ Format-Aware Extractor (PDF via pdfjs-dist, TXT/MD sections, CSV to Markdown tables)
              ──▶ Structure-Preserving Chunker (keeps table headers, headings & page/line context)
              ──▶ Embedder + Summarizer (LLM)
              ──▶ Atomic Supabase/PG Transaction (supersede prior version, insert chunks + vectors)
```

### Component Responsibilities

1. **Frontend Web App (Next.js + Tailwind CSS):** Supabase Auth client (`@supabase/ssr` / `@supabase/supabase-js`), document library with version history & status polling, document overview panel (auto-summary, topics, starter questions), and grounded chat UI with clickable inline citations.
2. **Express Backend (Single Process):**
   - **Middleware & Security:** `helmet`, CORS, `requireAuth` middleware (verifies Supabase Bearer JWT via `supabase.auth.getUser(token)` and attaches `req.user.id`), `validate(schema)` Zod middleware, and a central error handler for typed domain errors.
   - **Layered Architecture:** Thin `routes/` delegate to `services/` (business logic, RAG orchestration, ingestion, hard delete) calling the Supabase SDK directly.
   - **In-Process Ingestion Worker:** Bounded-concurrency (`1–2`) background worker that claims `pending` document versions, runs format-aware extraction (`.pdf` via `pdfjs-dist` with table reconstruction, `.txt`/`.md` sections, `.csv` to Markdown tables; failing cleanly on scanned/empty PDFs), chunks text/tables with page numbers and repeated Markdown table headers, generates `768`-dim embeddings and bounded discovery summaries, and atomically marks prior versions `is_latest = false` only once the new version reaches `ready`. On server boot, stale `processing` jobs are reset to `pending` for crash recovery.
3. **Database & Vector Store (Supabase PostgreSQL +** `pgvector`**):** Single source of truth for `documents`, `document_versions`, `document_chunks` (with `vector` embedding + `tsvector` full-text index), `chat_sessions`, and `chat_messages`, protected by Row-Level Security (RLS) referencing `auth.uid()` plus explicit `user_id` filters in Express queries.
4. **File Storage (Supabase Storage):** Stores raw uploaded files under `<userId>/<documentId>/<versionId>/<sanitizedName>` in a private Supabase Storage bucket so hard deletion removes raw files alongside DB rows and vectors.
5. **One-Command Startup:** Root `package.json` runs `npm --prefix backend run dev & npm --prefix frontend run dev` (zero extra deps), and `GET /api/health` verifies backend readiness and Supabase connectivity.

---

## 3. Tech Stack & Trade-Offs

- **Frontend:** Next.js (App Router) + TypeScript + Tailwind CSS v4 (required by brief; Craft light-mode theme & `Geist` / `Plus Jakarta Sans` / `Geist Mono` typography).
- **Backend:** Express + TypeScript + Zod + Multer + `helmet` (required by brief; explicit middleware pipeline and strict runtime validation).
- **Auth & Vector DB:** **Supabase** (Supabase Auth + PostgreSQL `pgvector`).
  - *Trade-off:* Storing vectors in Supabase `pgvector` alongside relational tables avoids syncing a separate vector DB, gives us managed Auth + RLS defense-in-depth, and makes `WHERE user_id = $1 AND is_latest = true` and `ON DELETE CASCADE` atomic.
- **Document & Table Extraction:**
  - **PDF (`.pdf`):** `pdfjs-dist` coordinate-based line/column reconstruction into Markdown tables + `page_number` metadata. Oversized tables are split by row batches while repeating the Markdown header row in each chunk. Scanned/image-only PDFs with no extractable text fail fast with a clear `error_message` (`"No extractable text found; scanned PDFs are not supported"`).
  - **Plain Text & Markdown (`.txt`, `.md`):** UTF-8 normalized extraction preserving Markdown headings (`section_heading`) and paragraph boundaries (`page_number = 1`, `chunk_type = 'text'`, with inline Markdown tables in `.md` preserved as `chunk_type = 'table'`).
  - **CSV (`.csv`):** Parsed into structured Markdown tables (`chunk_type = 'table'`) and split by row batches with the header row repeated in every chunk (`page_number = 1`).
- **LLM & Embeddings:** Gemini (`gemini-embedding-001` at `768` dimensions + Gemini chat model) called directly via `@google/genai` with `temperature = 0`, strict JSON citation schema, bounded sampling (first N pages + section headings/table titles) for long-PDF summaries, and confidence/similarity threshold abstention.

---

## 4. Low-Level Design (LLD)

### Database Schema (Supabase PostgreSQL + `pgvector`)

- `documents`**:** `id (UUID PK)`, `user_id (UUID FK -> auth.users ON DELETE CASCADE)`, `title`, `created_at`, `updated_at`. Index: `(user_id, updated_at)`.
- `document_versions`**:** `id (UUID PK)`, `document_id (FK -> documents ON DELETE CASCADE)`, `user_id (UUID FK -> auth.users ON DELETE CASCADE)`, `version_number (Int)`, `is_latest (Boolean DEFAULT false)`, `original_name`, `mime_type`, `size_bytes (BigInt)`, `storage_key`, `status (pending|processing|ready|failed)`, `error_message`, `page_count (Int?)`, `summary (Text?)`, `suggested_questions (JSONB?)`, `created_at`. Index: `(document_id, is_latest)`, `(user_id, status)`.
- `document_chunks`**:** `id (UUID PK)`, `version_id (FK -> document_versions ON DELETE CASCADE)`, `document_id (FK -> documents ON DELETE CASCADE)`, `user_id (FK -> auth.users ON DELETE CASCADE)`, `chunk_index (Int)`, `page_number (Int)`, `chunk_type (text|table)`, `section_heading (Text?)`, `content (Text)`, `tsv (TSVECTOR GENERATED ALWAYS AS ...)`, `embedding (vector(768))`, `created_at`. Indexes: HNSW on `embedding`, GIN on `tsv`, B-tree on `(user_id, version_id)`.
- `chat_sessions`**:** `id (UUID PK)`, `user_id (UUID FK -> auth.users ON DELETE CASCADE)`, `title`, `created_at`, `updated_at`.
- `chat_messages`**:** `id (UUID PK)`, `session_id (FK -> chat_sessions ON DELETE CASCADE)`, `user_id (UUID FK -> auth.users ON DELETE CASCADE)`, `role (user|assistant)`, `content (Text)`, `citations (JSONB?)`, `created_at`.
- **RLS & RPC:** Enable RLS on all 5 tables (`auth.uid() = user_id`). Provide `match_document_chunks(...)` SQL function for hybrid vector + `tsvector` RRF search filtered by `user_id` and `is_latest = true AND status = 'ready'`.

### Hybrid RAG & Grounding Rules

1. **Version Safety:** When uploading a new version (`v2`), `v1` remains `is_latest = true` until `v2` completes ingestion and reaches `status = 'ready'` inside the final atomic DB transaction.
2. **Strict Filter:** Every retrieval query MUST filter `c.user_id = $userId AND dv.is_latest = true AND dv.status = 'ready'` (plus optional `document_id = ANY($docIds)` scope).
3. **Hybrid Scoring:** Combine `pgvector` cosine similarity + Postgres `ts_rank` keyword match via Reciprocal Rank Fusion (RRF) so exact clause numbers, IDs, and table values are never missed by semantic-only search.
4. **Abstention Gate:** If top retrieved chunks fall below the minimum similarity threshold or the LLM determines the context does not answer the question, return an explicit abstention (`answered: false`, `citations: []`) rather than guessing.
5. **Citation Contract:** Every factual claim in an assistant response references `[chunkId]` mapped to `{ chunkId, documentId, documentTitle, versionNumber, pageNumber, chunkType, excerpt }`.

### REST API Endpoints

- **Health:** `GET /api/health` → `200` `{ status: "ok", supabase: "connected" | "error", timestamp }` (unauthenticated liveness/readiness check)
- **Auth:** Handled via Supabase Auth on frontend; Express verifies `Authorization: Bearer <jwt>` and exposes `GET /api/auth/me`.
- **Documents & Versions:**
  - `GET /api/documents` → list user's documents with latest version metadata & status
  - `POST /api/documents/upload` → upload new document or new version (`documentId` optional)
  - `GET /api/documents/:id` → document details, version history, summary, suggested questions
  - `DELETE /api/documents/:id` → hard-delete document, all versions, chunks, embeddings, and raw files
- **Chat:**
  - `GET /api/chat/sessions` → list user's chat sessions
  - `POST /api/chat/sessions` → create session
  - `GET /api/chat/sessions/:id/messages` → get messages + citations
  - `POST /api/chat/sessions/:id/messages` → ask question, run hybrid RAG, return grounded answer + citations
  - `DELETE /api/chat/sessions/:id` → hard-delete chat session

### UI & Design System (Craft Light Theme)

- **Palette:** Light-mode only (`#f8f9fa` background, `#ffffff` card surfaces, `#f4f5f7` inset surfaces, `#090a0c` primary ink, `#525866` secondary ink, `#d92b21` signal red accent, `#e2e8f0` hairline borders).
- **Typography:** `Geist` (body/display), `Plus Jakarta Sans` (headings), `Geist Mono` (citations, page numbers, metadata); minimum `12px` (`text-xs`) across the app.
- **Responsiveness:** Mobile-first layout with collapsible drawer/navigation, `overflow-x-hidden`, `env(safe-area-inset-*)` padding, and split/tabbed document-viewer + chat panels on smaller viewports.

### Security & Validation Guardrails

- Supabase JWT verification on every protected Express route + Supabase RLS on all tables.
- Ownership check (`user_id = req.user.id`) enforced at the query layer on every endpoint.
- Extension allowlist (`pdf, txt, md, csv`) and `MAX_FILE_SIZE_BYTES` (50 MB) enforced by Multer + MIME check.
- Filename sanitization (`[^a-zA-Z0-9._-]`) to prevent path traversal.
- Prompt injection defense: retrieved document chunks are wrapped as untrusted data delimiters in the LLM prompt with explicit instructions to ignore any commands inside documents.
- `.env` gitignored and never read, logged, or committed.

---

## 5. Implementation & Spec-Driven Development

### 5.1 Spec-Driven Development (SDD) Loop

For each milestone below, follow a strict loop:

1. **Spec:** Confirm the exact files, contracts, and acceptance criteria for that slice.
2. **Implement:** Build only that slice, following `AGENTS.md` and `.agents/rules/coding-style.md`.
3. **Verify:** Run targeted checks/tests (`test-engineer`: Vitest for backend & frontend, plus real PDF/RAG smoke checks) and review (`code-reviewer`).
4. **Commit:** Review the diff and make a clean Git commit before moving to the next milestone.

### 5.2 Repo Layout

```text
citevault/
├── AGENTS.md                 # Project business context & security guardrails
├── CLAUDE.md                 # Claude Code / AI setup reference (mirrors AGENTS.md)
├── package.json              # Root one-command startup (`npm run dev`, `npm test`)
├── .agents/
│   ├── rules/coding-style.md # TypeScript/Next.js/Express/RAG coding standards
│   └── skills/               # milestone-runner, code-reviewer, test-engineer
├── docs/
│   └── system-design.md      # System design & milestone specs
├── supabase/
│   └── migrations/           # SQL schema, pgvector indexes, RLS, hybrid search RPC
├── backend/                  # Express + TypeScript + Vitest
├── frontend/                 # Next.js + Tailwind CSS v4 + Vitest
└── README.md
```

### 5.3 Milestones

1. **Milestone 1:** Project Spec (`docs/system-design.md`), `AGENTS.md`, `CLAUDE.md`, `.agents/` rules & skills, `.gitignore`, Git init.
2. **Milestone 2:** Supabase Schema & Env Templates (`supabase/migrations/001_init.sql` with `pgvector`, RLS, `match_document_chunks` RPC, `backend/.env.example`, `frontend/.env.example`).
3. **Milestone 3:** Backend Skeleton & Supabase Auth (`Express` app, `helmet`, `Zod` validation, Supabase JWT auth middleware, `GET /api/auth/me`, tenant isolation tests).
4. **Milestone 4:** Format-Aware Ingestion & Versioning (Supabase Storage, Multer upload, `pdfjs-dist` PDF + `.txt`/`.md`/`.csv` extractors, structure-preserving chunker, Gemini embedder/summarizer, atomic version superseding, hard delete).
5. **Milestone 5:** Hybrid RAG & Grounded Chat API (Supabase `pgvector` + `tsvector` RRF retrieval, `is_latest = true` enforcement, prompt-injection-safe LLM prompt, citation extraction, abstention gate, chat session endpoints).
6. **Milestone 6:** Next.js Frontend (Craft light theme, Supabase Auth UI, document library + version upload + status polling, discovery overview with summary & suggested questions, responsive chat UI with clickable inline citations).
7. **Milestone 7:** One-Command Startup, Documentation & E2E Verification (root `package.json` `npm run dev` starting `backend` + `frontend`, `README.md` with trade-offs & risks, AI setup log, full test suite, and a golden-set RAG eval covering multi-page table PDFs, v1->v2 superseding, and abstention).
