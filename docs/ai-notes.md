# AI setup & where the AI was wrong

## Setup

- **Tool:** Claude Code in VS Code.
- **Rules file:** [`CLAUDE.md`](../CLAUDE.md), which holds the project invariants the agent must not break.
- **Process:**
  1. Requirement gathering from the brief: each user quote became a testable requirement.
  2. An implementation plan.
  3. Build in milestones, running typecheck, lint and tests before each commit.

## Log: AI mistakes and how they were caught

### 1. Proposed `rewrites` for the API proxy (Milestone 1)

- **What the AI did:** the implementation plan said to proxy `/api/*` to Express with Next.js `rewrites`, configured from an env var.
- **Why it was wrong:**
  - The project uses Next.js 16. Its bundled docs show rewrites are resolved when the app is built, so the API address would be baked into the Docker image and couldn't be changed per environment.
  - The docs also show that Next 16's `proxy.ts` buffers request bodies and cuts them off at 10 MB. That would silently break 50 MB PDF uploads if an auth proxy were added later.
- **How it was caught:** the generated `AGENTS.md` warns that this Next.js version differs from training data. Reading `node_modules/next/dist/docs/` before writing the config turned up both issues.
- **Fix:** a streaming catch-all route handler (`apps/web/src/app/api/[...path]/route.ts`) that reads `API_INTERNAL_URL` when the server runs. The 10 MB caveat is recorded in `CLAUDE.md` so future agents won't add a `proxy.ts` that covers `/api`.

### 2. Proxy forwarded the server's bind address as the host (Milestone 2)

- **What the AI did:** the `/api/*` proxy built `X-Forwarded-Host` from `new URL(req.url).host`.
- **Why it was wrong:** inside the standalone Next.js server, `req.url` carries the bind address (`0.0.0.0:3000`), not the host the browser used. The API's same-origin check (CSRF defence) therefore rejected every legitimate sign-up from the real app with 403.
- **How it was caught:** all 25 unit tests passed, because supertest sets the headers directly. The bug only showed up in an end-to-end `curl` run through `docker compose`. The API logs showed `"x-forwarded-host":"0.0.0.0:3000"`.
- **Fix:** forward the incoming `Host` header instead. The same end-to-end run also showed that Next.js keeps a client-supplied `X-Forwarded-For` (it only fills the header when it's missing), so IPs could be faked to dodge rate limits. The proxy now picks the client IP by trusted hop count (`TRUSTED_PROXY_HOPS`), and sign-in has a second limiter keyed on the account's email.
- **Lesson:** run every milestone end-to-end through the real proxy, not only through supertest.

### 3. Proxy forwarded `Expect: 100-continue`, breaking uploads over 1 MB (Milestone 3)

- **What the AI did:** the proxy's list of headers to strip left out `Expect` (and a few other hop-by-hop headers).
- **How it was caught:** another end-to-end run through Docker. A 1 MB upload worked, but 5 MB and above returned 502. Making the proxy log `err.cause.code` showed `UND_ERR_NOT_SUPPORTED`. curl sends `Expect: 100-continue` for bodies over 1 MB, and Node's `fetch` (undici) refuses to send that header.
- **Fix:** strip all standard hop-by-hop headers, `expect` included. A 20 MB upload now round-trips byte for byte, and 52.5 MB gets a clean 413.

### 4. Defaulted to a retired Gemini model, and lost answers to "thinking" tokens (Milestone 4)

- **What the AI did:** it set `GEMINI_CHAT_MODEL=gemini-2.5-flash` from its training knowledge, and capped JSON replies at a tight `maxOutputTokens`.
- **How it was caught:** the first smoke test with a real key. Embeddings worked, but generation returned 404. Listing the models available to the key showed newer Flash models. Probing each one turned up two more problems:
  - `gemini-3.6-flash` returned an empty reply. Its usage metadata showed about 180 "thought" tokens spent before the answer, so the output limit was used up by reasoning.
  - Two newer models returned 503 (overloaded on the free tier).
- **Fix:**
  - Defaults are now `gemini-3.6-flash`, with an automatic fallback to `gemini-3.5-flash-lite` when the main model is overloaded or unavailable.
  - Output limits get 2,048 tokens of headroom for thinking.
  - An empty reply is raised as an error instead of being treated as "no content".
  - The end-to-end run also showed running headers surviving in 2-page PDFs; fixed, with a test.
- **Lesson:** model names and behaviour change faster than training data. Check against the live API before building on them.

### 5. Picked the primary model by reputation and kept a deprecated parameter (Gemini review)

- **What the AI did:** after fixing the 404, it made `gemini-3.6-flash` the primary model because it's the "bigger" Flash model. It also kept sending `temperature`.
- **How it was caught:** the review asked for model IDs to be checked against Google's live docs and our key, not training knowledge.
  - The docs say `temperature` is ignored on 3.6+ and will become a 400 error.
  - Measured probes showed 3.6-flash failing about half the time on the free tier (504 after 29.5 s, 503, 429), while `gemini-3.5-flash-lite` gave equally correct, cited answers in 1–4 s.
  - A unit test for the overall deadline also showed the client retrying a timed-out model with 4 s left, instead of switching to the fallback.
- **Fix:**
  - `gemini-3.5-flash-lite` is now primary and `gemini-3.6-flash` the fallback, both at minimal thinking.
  - `temperature` is removed.
  - Per-attempt and overall time limits.
  - A same-model retry only happens when a full attempt still fits before the deadline.
  - The reasoning is in `docs/decisions.md`.
