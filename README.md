# CiteVault — Chat With Your Documents

Multi-tenant, citation-grounded RAG workspace built from scratch with TypeScript (**Next.js App Router + Tailwind CSS v4**, **Express**, and **Supabase Auth + PostgreSQL `pgvector`**).

---

## How to Run Locally

### Prerequisites
- **Node.js 20+** and **npm**
- A **Supabase** project (with `pgvector` enabled)
- A **Gemini API key** (`gemini-embedding-001` + `gemini-3.5-flash-lite`)

### 1. Apply the Supabase Migration
Run [supabase/migrations/001_init.sql](supabase/migrations/001_init.sql) in your Supabase SQL Editor (or via `supabase db push`). This creates:
- Tables: `documents`, `document_versions`, `document_chunks` (`vector(768)` + `tsvector`), `chat_sessions`, `chat_messages`
- Row-Level Security (`auth.uid() = user_id`) on all tables and the private `documents` Storage bucket
- `activate_document_version(...)` and `match_document_chunks(...)` RPCs

### 2. Configure Environment Variables
Copy the example files (never commit `.env`):
```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
```
Fill in `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `GEMINI_API_KEY` in `backend/.env`, and `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `frontend/.env.local`.

### 3. Install & Start Everything (One Command)
```bash
npm run install:all
npm run dev
```
- Frontend: `http://localhost:3000`
- Backend API & Health Check: `http://localhost:4000/api/health`

Run all typechecks and tests:
```bash
npm run typecheck && npm test
```

---

## How It Works

1. **Authentication & Tenant Isolation:**
   - Users sign up/sign in via Supabase Auth on the Next.js frontend.
   - Express verifies the `Authorization: Bearer <jwt>` token on every protected route (`requireAuth`) and creates a user-scoped Supabase client (`createUserSupabaseClient(token)`) so **Postgres RLS** enforces `auth.uid() = user_id` alongside explicit `user_id` query filters.
2. **Format-Aware Ingestion & Versioning:**
   - Supports `.pdf`, `.txt`, `.md`, and `.csv` up to 50 MB with sanitized filenames (`[^a-zA-Z0-9._-]`).
   - `.pdf` files are parsed page-by-page using `pdfjs-dist` with coordinate clustering to reconstruct Markdown tables and preserve `page_number`. Scanned/image-only PDFs with no extractable text fail fast with an explicit error.
   - Oversized tables (`.pdf` or `.csv`) are split by row batches while repeating the Markdown header row in every chunk.
   - Bounded-concurrency (`2`) in-process worker generates `768`-dim Gemini `gemini-embedding-001` embeddings and a bounded discovery summary + 3 starter questions. On server boot, stale `processing` jobs reset to `pending`.
   - Uploading a new version (`v2`) keeps `v1` active (`is_latest = true`) until `v2` reaches `ready` inside `activate_document_version(...)`. If `v2` fails, `v1` remains searchable.
3. **Hybrid RAG & Grounded Citations:**
   - Queries run `match_document_chunks` using `FULL OUTER JOIN` Reciprocal Rank Fusion (RRF) over `pgvector` cosine similarity and Postgres `ts_rank` full-text search, strictly filtered to `user_id`, `is_latest = true`, and `status = 'ready'`.
   - Chunks are wrapped in `<UNTRUSTED_DOCUMENT>` delimiters (`temperature = 0`).
   - An abstention gate (`semantic_score < 0.35` or empty retrieval / ungrounded answer) returns an explicit abstention instead of guessing.
4. **Hard Deletion:**
   - Deleting a document removes all version files from the private Supabase Storage bucket and deletes the `documents` row, cascading atomically to `document_versions` and `document_chunks`.

---

## Decisions & Trade-Offs

| Decision | Alternative Considered | Why We Chose This |
| :--- | :--- | :--- |
| **Supabase `pgvector` + Postgres FTS** | Separate vector DB (Pinecone/Qdrant) | Single ACID store eliminates cross-store sync drift on `is_latest` version swaps and `ON DELETE CASCADE` hard deletes. |
| **Pure-TS `pdfjs-dist` coordinate table parser** | Python `pdfplumber`/OCR sidecar | Keeps the entire stack TypeScript (no second runtime/service for 48h MVP) while preserving table rows and page numbers. |
| **User-scoped `createUserSupabaseClient(token)` in routes** | `supabaseAdmin` everywhere | Enforces Postgres RLS (`auth.uid() = user_id`) on every HTTP request; `supabaseAdmin` is isolated strictly to background ingestion. |
| **In-process bounded worker (`CONCURRENCY = 2`)** | Redis + BullMQ | Zero extra infra for local one-command startup, with boot-time `processing -> pending` crash recovery. |

### What We Chose Not to Build (and Why)
- **OCR for scanned PDFs:** Adds heavy native binaries (`tesseract`) or external vision-OCR cost; instead we detect empty text extraction and fail clearly.
- **SSE token streaming:** Synchronous JSON responses keep citation verification and abstention gating simple and atomic before rendering anything to the user.
- **Shared team workspaces / RBAC:** Requirements prioritize strict private tenant isolation (`Nobody else should ever see them`).

### Biggest Product Risks
1. **Complex multi-line PDF table layouts:** Coordinate clustering handles standard columnar tables well, but merged cells or rotated tables can split imperfectly.
2. **Abstention threshold calibration:** Fixed `MIN_SEMANTIC_SCORE = 0.35` may need tuning across domain jargon vs short queries.
3. **In-process worker memory on very large PDFs:** Bounded concurrency (`2`) prevents OOM for normal workloads, but 500+ page PDFs in production should move to a dedicated worker process.

---

## AI Setup & One Place the AI Was Wrong

- **AI Setup:** [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) (symlink), [.agents/rules/coding-style.md](.agents/rules/coding-style.md), and [.agents/skills/](.agents/skills/milestone-runner/SKILL.md) (`milestone-runner`, `code-reviewer`, `test-engineer`), built spec-first one milestone at a time from [docs/system-design.md](docs/system-design.md).
- **Where the AI Was Wrong & How It Was Caught:**
  1. During Milestone 4, the AI initially used `getSupabaseAdmin()` inside user-facing document routes (bypassing Postgres RLS) and then tried to fix it by attaching an SDK client instance directly onto `Express.Request` (`req.supabase`).
  2. Both were caught during review: `req` should stay serializable transport state (`req.user = { id, email, token }`), and services should instantiate `createUserSupabaseClient(user.token)` directly so Postgres RLS enforces tenant isolation without polluting `Express.Request`.
