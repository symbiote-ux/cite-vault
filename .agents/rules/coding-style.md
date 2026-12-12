---
trigger: always_on
---
# Coding Style & Engineering Best Practices

## TypeScript & Express (Backend)
- **Strict TypeScript:** `strict: true`, explicit return types on exported/public functions, no `any` (use `unknown` + Zod or type guards).
- **Layered Architecture:** Keep Express route handlers thin (`routes/` -> `services/`). Validate every request body/params/query with `zod` middleware before reaching services.
- **Supabase Auth & DB:** Verify Bearer JWTs via Supabase Auth middleware to populate `req.user.id`. Never expose `SUPABASE_SERVICE_ROLE_KEY` to client responses or frontend code.
- **Explicit Domain Errors:** Throw typed HTTP/domain errors (e.g., `NotFoundError`, `ForbiddenError`, `ValidationError`, `UnsupportedFileError`) handled by a central Express error middleware rather than ad-hoc `res.status(...)` in services.
- **Control Flow:** Keep functions small and single-purpose with shallow nesting and early returns.
- **Testing:** Use **Vitest** (`backend/**/*.test.ts`) + `supertest` for unit and API integration tests. Mock external LLM/embedding/Supabase boundaries in unit tests, and test real SQL/pgvector filters in integration tests.

## Next.js & Tailwind CSS (Frontend)
- **Design System (Craft Light Theme):** Light-mode Craft theme (`#f8f9fa` background, `#ffffff` cards, `#090a0c` ink, `#d92b21` accent), `Geist` / `Plus Jakarta Sans` / `Geist Mono` fonts, minimum `12px` text, mobile-first responsive layout.
- **App Router & Typed API Layer:** Keep API fetchers and shared response types isolated in `src/lib/api.ts`, separate from UI components.
- **Clean State & Polling:** Clean up polling intervals (`useEffect` cleanup) when document processing reaches `ready` or `failed`.
- **Testing:** Use **Vitest** (`frontend/**/*.test.tsx`) + Testing Library for component, citation-rendering, and state tests.

## RAG, Security & Repo Rules
- **Tenant & Version Filters:** Every chunk/document query MUST filter `user_id = $userId`; every RAG retrieval query MUST filter `is_latest = true AND status = 'ready'`.
- **Parameterized SQL Only:** Never interpolate variables into SQL strings.
- **File Safety:** Sanitize filenames (`[^a-zA-Z0-9._-]`), enforce extension/size allowlists, and clean up failed/deleted files cleanly.
- **Secrets:** Never read, print, or commit `.env` files.
- **Spec Alignment:** Check `requirements.txt` and `docs/system-design.md` before adding any feature, dependency, or abstraction.
