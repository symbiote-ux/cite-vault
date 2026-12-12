---
name: code-reviewer
description: >
  Project Code Reviewer agent skill. Reviews code changes against requirements.txt,
  docs/system-design.md, TypeScript/Express/Next.js coding style, Supabase/RAG
  guardrails, and over-engineering (ponytail) before a milestone commit.
---

# Code Reviewer Agent

When reviewing a milestone or `git diff`:

## 1. Spec & Scope Check
- Verify changes match the active milestone in `docs/system-design.md` and `requirements.txt`.
- Flag any unrequested features, premature abstractions, or scope creep into future milestones.

## 2. Security, Supabase & RAG Guardrails
- Confirm **tenant isolation**: Express verifies Supabase JWT, every document/version/chunk/chat query filters by `user_id = req.user.id`, and Supabase RLS policies are enabled.
- Confirm **version accuracy**: RAG retrieval strictly filters `is_latest = true AND status = 'ready'` so superseded versions never leak.
- Confirm **hard deletion**: deleting a document removes DB rows, embeddings, and raw files on disk/storage.
- Confirm **input & file safety**: `zod` validation on all endpoints, sanitized filenames (`[^a-zA-Z0-9._-]`), extension/size allowlists, and parameterized SQL only.
- Confirm **prompt injection defense**: retrieved chunks are delimited as untrusted data in LLM prompts.
- Confirm `.env` is never read, logged, or staged for commit, and `SUPABASE_SERVICE_ROLE_KEY` is never exposed to the frontend.

## 3. Coding Style & Quality
- Check for strict TypeScript (no `any`), explicit return types on exported functions, shallow nesting with early returns.
- Verify central Express error handling and typed domain errors are used.
- Verify frontend matches the Craft light theme tokens, fonts, and mobile responsiveness.
- Verify no duplicated logic or dead code.

## 4. Output Format
Return a concise review with:
- **Blockers** (must fix before commit)
- **Suggestions** (optional improvements)
- **Verdict:** `APPROVE` or `REQUEST_CHANGES`
