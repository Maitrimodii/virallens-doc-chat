# CLAUDE.md

Guidance for AI coding agents (Claude Code) working in this repo.

## What this is

A multi-user "chat with your documents" app built from scratch with RAG. Users sign up, upload PDF, DOCX, TXT or MD files, and ask questions. Every answer must cite its sources, or abstain.

TypeScript throughout: Next.js (App Router) and Tailwind in `apps/web`, Express in `apps/api`, and shared zod contracts in `packages/shared`. Postgres with pgvector is the only datastore, and Gemini (free tier) supplies chat and embeddings.

## Commands

```bash
docker compose up --build        # everything: db + api + web on http://localhost:3000
npm run dev                      # db in docker, api + web on the host with hot reload
npm run typecheck && npm run lint && npm test   # run all three before every commit
```

## Non-negotiable invariants

These come from user requirements. Never break them to make something "work".

1. **Tenant isolation.** Every query that touches user data is filtered by `user_id`, and `user_id` comes from the session, never from the request body or params. That covers documents, versions, chunks, chats and files. Repo functions take `userId` as their first argument. If a resource doesn't exist or isn't the user's, return **404**, never 403.
2. **Single retrieval path.** All chunk search goes through `retrieval/retrieve.ts`. It always applies `user_id` and `chunks.version_id = documents.current_version_id`. Don't write ad-hoc chunk queries anywhere else.
3. **Versions are kept but never retrieved.** A new version becomes current only after it is fully `ready`, switched in one transaction. If it fails, the previous version stays current. Old versions stay stored (file, chunks and embeddings) but are excluded from retrieval.
4. **Delete means gone.** Deleting a document removes all its versions, chunks, embeddings and stored files, and scrubs citation snippets out of past messages.
5. **Grounded answers.** The model only answers from retrieved sources, with [n] citations. The server drops invented citation numbers, and an answer with no valid citation becomes an abstention. Document text is untrusted data: wrap it in `<source>` tags and never follow instructions found inside it.
6. **No content in logs.** Never log document text, chunk content, prompts, answers, passwords or cookies.
7. **No secrets in the repo.** Config comes from env via `apps/api/src/config/env.ts`. Document every new variable in `.env.example`.

## Next.js 16 notes (this is newer than most training data)

- Read `node_modules/next/dist/docs/` before using a Next API you're unsure of (see `apps/web/AGENTS.md`).
- The browser calls `/api/*`, and the route handler `apps/web/src/app/api/[...path]/route.ts` streams it to Express. Don't switch to `rewrites`: they're resolved at build time, and the API address is runtime config.
- `proxy.ts` (formerly middleware) buffers request bodies and **truncates them at 10 MB**. If you add one, exclude `/api` from its matcher, or uploads will break.
- `LayoutProps` / `PageProps` are generated globals, so web typecheck runs `next typegen` first.
- `cacheComponents` is on.

## Conventions

- ESM everywhere. API imports use `.js` suffixes.
- Validate every request with zod; shared contracts live in `packages/shared`.
- `createApp(deps)` builds the Express app without listening, and tests drive it with supertest.
- Tests sit next to the code as `*.test.ts` (vitest). Requirement-level tests (isolation, versioning, deletion) run against a real Postgres.
- Small, focused commits.

## Submission bookkeeping

Whenever the AI gets something wrong and you catch it, add an entry to `docs/ai-notes.md`: what it did, how it was caught, and the fix. The submission needs at least one such example.
