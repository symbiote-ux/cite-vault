# Project Agent & Development Guardrails

## Business Context
- **Product:** CiteVault — Multi-tenant "Chat With Your Documents" web app built from scratch using RAG.
- **Stack Constraint:** TypeScript throughout — Next.js + Tailwind CSS frontend, Express backend, **Supabase** (Auth + PostgreSQL + `pgvector`).
- **Design System:** Light-mode Craft theme (`#f8f9fa` background, `#ffffff` cards, `#090a0c` ink, `#d92b21` accent), `Geist` / `Plus Jakarta Sans` / `Geist Mono` fonts, minimum `12px` text, and mobile-first responsive layout.
- **Core Product Promises:**
  1. **Grounded Answers Only:** Never hallucinate or extrapolate. Every factual claim must cite a retrieved chunk (document, version, page, excerpt). If evidence is missing, abstain explicitly.
  2. **Strict Tenant Isolation:** Every query, vector search, file path, and API route must scope strictly by `req.user.id` (verified via Supabase JWT) backed by Supabase RLS.
  3. **Version Accuracy:** Uploading a newer version must supersede prior versions (`is_latest = true` filter on all retrieval).
  4. **Table-Aware PDFs:** Preserve table structure (Markdown tables) and page numbers during extraction and chunking.
  5. **Hard Deletion:** Deleting a document permanently removes DB rows, embeddings, and raw files.

## Spec-Driven Development Workflow
1. Work strictly one milestone at a time from `docs/system-design.md`.
2. Do not jump ahead or scaffold unrequested milestones.
3. Verify each milestone (typecheck, unit/integration tests, or smoke test) before handing off for Git commit.

## Security & Code Guardrails
- **Secrets:** Never read, print, or commit `.env` files. Only create/update `.env.example`. Never expose `SUPABASE_SERVICE_ROLE_KEY` to the frontend.
- **SQL & Tenant Safety:** Always use parameterized queries or Supabase RPCs; never interpolate user input into SQL. Always include `user_id = $userId` in document/chunk/chat queries.
- **Input Validation:** Sanitize filenames (`[^a-zA-Z0-9._-]`), enforce extension/size allowlists (`pdf, txt, md, csv`), and validate all request bodies/params with `zod`.
- **Prompt Injection Defense:** Wrap retrieved document chunks in explicit untrusted-data delimiters and instruct the LLM to ignore any instructions embedded inside documents.
- **Simplicity:** Follow the lean LLD in `docs/system-design.md` (no unnecessary microservices, external vector DBs, or speculative abstractions).
