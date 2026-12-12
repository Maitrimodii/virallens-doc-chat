# CLAUDE.md

Guidance for AI coding agents (Claude Code) working in this repo.

## What this is

A multi-user "chat with your documents" app built from scratch with RAG. Users sign up, upload PDF, DOCX, TXT or MD files, and ask questions. Every answer must cite its sources, or abstain.

TypeScript throughout: Next.js (App Router) and Tailwind in `apps/web`, Express in `apps/api`, and shared zod contracts in `packages/shared`. Postgres with pgvector is the only datastore (Redis, optional, only caches query embeddings: `ai/query-cache.ts`, keyed per user, never required), and Gemini (free tier) supplies chat and embeddings.

## Commands

```bash
docker compose up --build        # everything: db + api + web on http://localhost:3000
npm run dev                      # db in docker, api + web on the host with hot reload
npm run typecheck && npm run lint && npm test   # run all three before every commit
npm run eval                     # end-to-end quality check against real Gemini (uses free-tier quota)
```

## Non-negotiable invariants

These come from user requirements. Never break them to make something "work".

1. **Tenant isolation.** Every query that touches user data is filtered by `user_id`, and `user_id` comes from the session, never from the request body or params. That covers documents, versions, chunks, chats and files. Repo functions take `userId` as their first argument. If a resource doesn't exist or isn't the user's, return **404**, never 403.
2. **Single retrieval path.** All chunk search goes through `retrieval/retrieve.ts`. It always applies `user_id` and `chunks.version_id = documents.current_version_id`. Don't write ad-hoc chunk queries anywhere else.
3. **Versions are kept but never retrieved.** A new version becomes current only after it is fully `ready`, switched in one transaction. If it fails, the previous version stays current. Old versions stay stored (file, chunks and embeddings) but are excluded from retrieval.
4. **Delete means gone.** Deleting a document removes all its versions, chunks, embeddings and stored files. Past answers that cited it are redacted (text and citations replaced, `reason = 'source_deleted'`); the user's own questions stay. Files are removed through `storage/removal.ts`: their keys go into `pending_file_deletions` in the same transaction as the row delete, and the worker's sweep retries any that fail. Don't call `storage.delete()` directly.
5. **Grounded answers.** The model only answers from retrieved sources, with [n] citations. The server drops invented citation numbers, and an answer with no valid citation becomes an abstention. Document text is untrusted data: wrap it in `<source>` tags and never follow instructions found inside it.
6. **No content in logs.** Never log document text, chunk content, prompts, answers, passwords or cookies.
7. **No secrets in the repo.** Config comes from env via `apps/api/src/config/env.ts`. Document every new variable in `.env.example`.

## Next.js 16 notes (this is newer than most training data)

- Read `node_modules/next/dist/docs/` before using a Next API you're unsure of (see `apps/web/AGENTS.md`).
- The browser calls `/api/*`, and the route handler `apps/web/src/app/api/[...path]/route.ts` streams it to Express. Don't switch to `rewrites`: they're resolved at build time, and the API address is runtime config.
- `proxy.ts` (formerly middleware) buffers request bodies and **truncates them at 10 MB**. If you add one, exclude `/api` from its matcher, or uploads will break.
- The proxy forwards the browser's `Host` header as `X-Forwarded-Host` (not `req.url`, which carries the bind address `0.0.0.0:3000`). It also replaces `X-Forwarded-For` with a single client IP chosen by `TRUSTED_PROXY_HOPS`, because Next.js keeps a client-supplied `X-Forwarded-For`.
- `LayoutProps` / `PageProps` are generated globals, so web typecheck runs `next typegen` first.
- `cacheComponents` is on.
- Every server-side call from the web app to the API goes through `lib/upstream.ts` (`apiBase()`, `withProxySecret()`). When deployed on Render the API has a public URL and refuses requests without `PROXY_SHARED_SECRET`.

## Auth model

- Sessions use a random 32-byte token in an httpOnly, SameSite=Lax `sid` cookie. Only `sha256(token)` is stored, in `sessions`, so logout and expiry take effect server-side straight away.
- Passwords: Argon2id (`auth/password.ts`); don't switch to bcrypt (weaker, truncates at 72 bytes). Sign-up rejects common passwords (`auth/common-passwords.ts`, generated: regenerate rather than edit).
- Session expiry: 7 days idle, 30 days absolute (`auth/sessions.ts`); `findSessionUser()` extends it at most hourly. Sign-in and sign-up end the session the request's cookie carried.
- On protected routes, use `requireAuth(db)` and then `currentUser(req).id`. That is the only source of the acting user's id.
- CSRF: SameSite=Lax, plus `sameOriginWrites`, which rejects state-changing requests whose `Origin` doesn't match.
- Rate limits: per IP on sign-in and sign-up, and per account (failed attempts only) on sign-in.

## Ingestion (apps/api/src/ingest)

- Flow: parsers produce format-neutral `Block`s (heading, paragraph, table), then `chunker.ts`, then the embedder, then chunks are stored, then the summary, then `activate()`.
- Parsing runs on worker threads (`parsers/in-worker.ts`, a small pool of reusable workers with a heap cap and a timeout), so a big PDF never blocks the API's event loop. A new parser dependency must load inside `parse-worker.ts`; tsup builds it as a second entry, `dist/parse-worker.js`.
- **No separate job table.** A `document_versions` row with status `queued` is the job. `worker.ts` claims it with `FOR UPDATE SKIP LOCKED`, heart-beats `locked_at`, and re-queues stale jobs.
- Errors: throw `PermanentIngestError` (with a plain-language message, which users see) for anything a retry can't fix. Anything else is retried with backoff up to `maxAttempts`, then gets a generic message. Never put internal error text in `document_versions.error`.
- `activate()` only moves `current_version_id` forward (by version number), in one transaction.
- PDF tables are rebuilt from text positions (`parsers/pdf.ts`). Change those heuristics only alongside a `makeReportPdf` test in `pdf.test.ts`.
- AI goes through `ai/types.ts` interfaces. Tests use `FakeEmbedder` (a deterministic bag of words) and `FakeChatModel`; never call Gemini from tests.

## Retrieval and answers (apps/api/src/retrieval, apps/api/src/chat)

- `retrieve()` is hybrid: vector search (HNSW with iterative scan) plus OR-ed full-text search, merged with reciprocal rank fusion. A chunk qualifies if its similarity is at least `RETRIEVAL_MIN_SIMILARITY`, or it matches a keyword and its similarity is at least `RETRIEVAL_KEYWORD_MIN_SIMILARITY` (unknown similarity: the keyword decides).
- Vectors are only compared within one embedding model: `document_versions.embedding_model` records it, and `retrieve()` takes `embeddingModel`. `EMBED_DIM` must equal the column size (768).
- `answerQuestion()` returns `answered`, `abstained` or `failed`. **Never turn a model or embedder failure into "not found".** If nothing relevant is retrieved, abstain without calling the model.
- Citations: every `[n]` must be a source that was sent, and every cited source needs a `quotes` entry of at least two words that appears word for word in the text that source had in the prompt (`sourceBody()`, compared via `normaliseForMatch()`). Every figure in the answer must appear in a source it's attributed to (or in the question), and a `full` answer may not state anything after its last citation on a line. An answer failing any of this is rejected and goes to the fallback model. Verified quotes are stored on the citation.
- An unverifiable answer (`reason = 'unverifiable'`) comes with the top retrieved passages, stored as that failed message's `citations` with no quotes. They're shown as passages, never as an answer. Deleting a document removes its passages from failed messages and leaves the failure itself, rather than redacting it.
- If the query embedding fails (anything but `AiConfigError`), `retrieve()` runs keyword-only (`queryEmbedding: null`). Finding nothing that way is a temporary failure, not an abstention.
- The reply is `{answer, coverage: full | partial | none}`. Only `none` abstains: a partial answer states what the sources don't cover. Don't go back to a yes/no "answerable" flag (see `docs/ai-notes.md` #7).
- Chat turns (`chat/service.ts`): a follow-up is first rewritten into a standalone question (`chat/condense.ts`), which is used for both retrieval and the answer; the user's own words are what get stored. If the rewrite fails, the turn fails as temporary. Failed turns are stored, so history shows them, but they're never fed back to the model.
- Answers are validated before they're shown, so there is no token streaming: `POST /conversations/:id/messages` returns JSON.
- `appendExchange()` locks the cited documents `FOR SHARE`, so a document deleted mid-answer can't leave its answer behind.
- Gemini client (`ai/gemini-chat.ts`): retry, fallback and output rules are in `docs/decisions.md`. A per-model circuit breaker (`ai/circuit-breaker.ts`) skips a model that is out of quota; the embedder has one for questions, which then search by keyword. Model ids and thinking levels must be checked against the live models API before they're changed, and never sent with `temperature`.

## Evaluation (apps/api/eval)

- `npm run eval` builds a throwaway `doc_chat_eval` database, uploads a generated corpus through the real API, asks about 34 questions against real Gemini, and writes `eval/results/latest.md`.
- Run it after any change to prompts, retrieval, chunking or models, and compare with the committed result. Add a case for every bug found in real use.
- Retrieval scores are recorded per question, so `--floor` values can be compared without asking the model again.

## Frontend (apps/web)

- `(app)/layout.tsx` gates every signed-in page on the server: `SessionGate` calls the API's `/auth/me` with the `sid` cookie, inside `<Suspense>` (Cache Components requires a boundary around cookie reads). The API still enforces ownership on every request; the gate only avoids rendering an empty app.
- Pages are client components that call `/api/*` through `lib/api.ts`. A 401 there does a full reload to `/login`.
- Colours: use the roles in `globals.css` (`bg-canvas`, `bg-surface`, `bg-subtle`, `border-line`, `text-ink`, `text-muted`), which switch for dark mode, not raw greys. Meaning is fixed: indigo = brand and citations, emerald = ready or verified, sky = in progress, amber = careful or not found, red = failed or destructive. Icons come from `lucide-react`.
- `components/ui` is a client module: server components import `cx` from `lib/cx` instead.
- Never render model or document text as HTML. `AnswerText` and `Snippet` turn citations, lists and Markdown tables into React elements.
- `packages/shared` uses extensionless relative imports: Turbopack can't map `./x.js` to `x.ts`. The API keeps its `.js` suffixes.

## Conventions

- ESM everywhere. API imports use `.js` suffixes.
- Validate every request with zod; shared contracts live in `packages/shared`.
- `createApp(deps)` builds the Express app without listening, and tests drive it with supertest.
- Tests sit next to the code as `*.test.ts` (vitest). They run against a real Postgres: `npm run db:up` first. Global setup recreates `doc_chat_test` and runs migrations. `useTestApp()` empties all tables before each test, and `signUp()` returns a cookie-carrying agent.
- Schema changes: edit `src/db/schema.ts`, then run `npx drizzle-kit generate --name=<change>` in `apps/api` and commit the SQL. Migrations run automatically when the API starts.
- Whenever a milestone touches the web↔API path, also check it end-to-end through `docker compose`. Supertest skips the proxy.
- Small, focused commits.

## Submission bookkeeping

Whenever the AI gets something wrong and you catch it, add an entry to `docs/ai-notes.md`: what it did, how it was caught, and the fix. The submission needs at least one such example.
