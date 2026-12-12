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

### 6. Said a setting was wired up when it wasn't (Milestone 5)

- **What the AI did:** in the Gemini review it added `GEMINI_DEADLINE_MS` to the env schema and `.env.example`, and reported that the 40 s overall deadline was configurable. `createAi()` never passed it to the client, so the client always used its built-in 40 s default and the variable did nothing.
- **How it was caught:** while wiring the chat routes, the AI re-read `ai/index.ts` and saw only `timeoutMs` being passed. The unit tests built `GeminiChatModel` directly, so none of them covered the env → client path.
- **Fix:** pass `deadlineMs`, and add `ai/index.test.ts`, which builds the client from env values and checks that the timeout, deadline and models reach it.
- **Lesson:** a setting isn't done until a test reads it from the environment.

### 7. Answer prompt abstained when the documents answered the question in part (Milestone 5)

- **What the AI did:** it designed the answer reply as `{answerable: boolean, answer}`, with the rule "if the sources don't contain the answer, answerable = false".
- **How it was caught:** the end-to-end run through Docker with real Gemini. After "What is the hotel cap in London?", the follow-up "And what about meals?" was rewritten to "What is the meal cap in London?". The policy only gives a general $65 daily allowance, so the model said the documents didn't contain the answer, even though it could see the $65. Replaying the turn locally showed the cause. In one run the model even wrote "they only specify a daily meal allowance of $65" while still marking the question unanswerable. "What is the hotel cap in Paris?" (where the general $180 rule applies) behaved the same way.
- **Fix:** the reply is now `{answer, coverage: full | partial | none}`, with `answer` first so the model writes from the sources before judging. "partial" means answer with what the sources say, cite it, and state what's missing. Only "none" abstains. Citations are still required and checked, and a live re-check showed the planted "unlimited leave [7]" injection was still ignored.
- **Lesson:** a yes/no "answerable" flag turns honest partial answers into misleading "not found" replies. Only real runs show it: every fake-model test passed.

### 8. Shared package imports that the web bundler couldn't resolve (Milestone 6)

- **What the AI did:** in Milestone 1 it wrote `packages/shared` with NodeNext-style `.js` suffixes (`export * from './schemas.js'`), copying the API's convention. Until the frontend existed, the web app only imported *types* from it, which are erased before bundling, so nothing ever resolved those paths.
- **How it was caught:** the first frontend import of a runtime value (`SUPPORTED_EXTENSIONS`) broke the Docker build: Turbopack reported "Can't resolve './chat.js'". Typecheck passed, because TypeScript maps `.js` to `.ts`; Turbopack doesn't, and has no `extensionAlias` option.
- **Fix:** extensionless imports in `packages/shared`. Every package uses `moduleResolution: Bundler`, and both consumers bundle it (tsup and Turbopack). The rule is now in CLAUDE.md.
- **Lesson:** a passing typecheck doesn't prove the bundler agrees. Build the real artifact before calling a step done.

### 9. Suggested-question spinner that never stopped (after Milestone 6)

- **What the AI did:** clicking a suggested question on a document card set an `asking` state (the button shows a spinner and the other suggestions are disabled), created a conversation, then called `router.push` to the chat. `asking` was only cleared on error, on the assumption that navigating away would unmount the card.
- **How it was caught:** the user saw the spinner still running next to the question after being taken to the chat. With `cacheComponents` on, Next.js 16 keeps the previous page mounted but hidden, so its state, spinner included, survives navigation and is still there when the user goes back.
- **Fix:** `router.push` and `setAsking(null)` run in one `startTransition`, so the spinner stays until the chat page commits and then clears. Checked in Docker: after asking and going back, the button is enabled again with no spinner.
- **Lesson:** under Cache Components, navigating away doesn't reset component state. Clear "in progress" UI explicitly.

### 10. A citation check that a one-word quote could pass (production-readiness review)

- **What the AI did:** the answer validator checked that every `[n]` was a real source and that each cited source had a quote found in it. It didn't check how long the quote was, whether the answer's figures were in the sources, or whether sentences after the citation were supported at all.
- **How it was caught:** a deep review of the RAG path, run with a probe script against the real `validateCitations`. It accepted "You get 40 leave days [1]" with the quote "days" (the source said 25), and "You get 25 days [1]. Unused days are paid out at 150% each December." with only the first sentence supported.
- **Fix:** quotes must be at least two words per part. Every figure must appear in a source it's attributed to (or in the question). A `full` answer may not state anything after its last citation on a line. Tests cover both probe replies (`answer.test.ts`, "grounding checks beyond the quote"). See `docs/decisions.md` → Validation.
- **Lesson:** "the quote exists in the source" isn't the same as "the source supports the answer". Probe a validator with adversarial replies, not just the model's usual ones.

### 11. A prompt tweak that made the model drop its citations (same review)

- **What the AI did:** alongside the stricter validator, it reworded the citation rule ("…placed at the end of the sentence it supports. Every sentence that states a fact needs a citation.").
- **How it was caught:** `npm run eval` against real Gemini. Two answerable questions failed as "temporary". The log showed the primary model's reply rejected as `invalid_citations`, then the fallback returning 504s. Replaying "What are the payment terms for Acme invoices?" with the same retrieved sources showed the cause. In 2 of 8 runs the model wrote the answer without any `[n]` (its quote was fine), an existing rule rejected it, and the old wording did this 0 times in 8. It wasn't one of the new checks.
- **Fix:** the original citation sentence is back. The new instructions (quotes of a few words, no calculated figures) stayed: with them the same replay passed every completed run. The client now logs which validation rule rejected a reply (ids and counts only), so the next case shows up in one run instead of needing a replay.
- **Lesson:** a wording change to a prompt is a behaviour change. Measure it on real replies before keeping it: the fake-model tests all passed.

### 12. Back after signing in showed the sign-in form with a spinner that never stopped (found in manual testing)

- **What the AI did:** the sign-in form went to the app with `window.location.assign()`, which adds a history entry, so the sign-in page stayed behind the app. Nothing sent a signed-in user away from `/login` or `/signup`, and nothing reset the form when the page came back.
- **How it was caught:** the user pressed Back after signing in, while testing for the demo. The browser restored the sign-in page from its back/forward cache exactly as it was frozen, mid-submit, so the button spun forever. Sign-out had the same flaw, with a worse effect: Back could show a cached page of the previous user's documents.
- **Fix:**
  - Sign-in and sign-out use `location.replace()`, so the page being left isn't kept in history.
  - `/login` and `/signup` redirect a signed-in user to the app (`RedirectIfSignedIn`).
  - A page restored from the back/forward cache reloads itself (`ReloadOnRestore`, in both layouts), so the server decides again what the current session may see.
  - Checked in a real browser through `docker compose`: Back after sign-up, sign-in and sign-out, and Back to a `/login` entry left by the "Create one" link.
- **Lesson:** a full page load still leaves history behind. Test Back and Forward, not just the forward path, especially around auth.
