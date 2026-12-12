# Decisions: Gemini generation

Verified on 2026-12-10 against Google's live documentation (now hosted at aistudio.google.com/docs: models, thinking, deprecations, api-errors, troubleshooting, terms) and against the live models API with our free-tier key.

## Models

| Role     | Model                   | Thinking | Why                                                                                                                                                                                       |
| -------- | ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary  | `gemini-3.5-flash-lite` | minimal  | Stable, no shutdown date, free on the free tier. Most available and fastest in every probe today (0.6–3.7 s, 0 thinking tokens). Google recommends it for new projects and document work. |
| Fallback | `gemini-3.6-flash`      | minimal  | Stable, no shutdown date, free tier. A separate quota from the primary, so a 429 on one doesn't block the other.                                                                          |

**Rejected:**

- `gemini-2.5-flash`: deprecated, returns 404 for our key. It was the original default, picked from training data.
- `gemini-3.5-flash` and `gemini-3.7-flash`: removed; their endpoints silently forward to other models.
- `gemini-3.8-flash`: overloaded (503s), and it doesn't support minimal thinking.
- `gemini-4-hydrogen`: overloaded (503s), and it rejects minimal thinking (400).
- `gemini-4-carbon` and `gemini-4-neon`: not on the free tier.

**Why lite is primary rather than 3.6-flash.** Quality was the same on every grounded probe: a table lookup, conflicting sources, an off-topic question and a prompt injection. Availability was not. In one session, 3.6-flash returned 504 after 29.5 s, then 503, then 429 on several calls. Lite answered almost every time. On the free tier, availability decides it. Both settings can be changed in `.env` (`GEMINI_CHAT_MODEL`, `GEMINI_FALLBACK_CHAT_MODEL`).

## Thinking and token budget

- On Gemini 3.x, thinking tokens **count against `maxOutputTokens`**. When the limit is reached during reasoning, the reply is cut off or empty, and the thinking tokens are still billed. Google's advice: lower the thinking level rather than shrink `maxOutputTokens`.
- Measured on a grounded Q&A prompt with 8 sources:
  - 3.6-flash at its default (**medium**) used 109–1,025 thinking tokens and took 4–20 s.
  - At **minimal** it used 0 thinking tokens, took 1–4.5 s, and was equally correct. It flagged the source conflict and declined the unanswerable question.
- Google's guidance agrees: "use minimal thinking for fact retrieval". Grounded Q&A is retrieval plus light synthesis over provided text.
- **`ANSWER_MAX_OUTPUT_TOKENS=2048`.** Observed answers are 30–70 output tokens. The large margin means a long answer, or occasional thinking at "near-off" minimal, can't hit the limit in normal use. When it does hit (`finishReason: MAX_TOKENS`), the reply is rejected and the fallback is tried. A cut-off reply is never shown.
- Summaries use a 1,024-token budget.
- **No `temperature`.** Gemini 3.6+ ignores it, and Google says sending it will become a 400.

## Failure handling

| Signal                                                                       | Same-model retry                                                                     | Fallback                                | Shown to the user as                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------- | ----------------------------------------------------------- |
| 429, 5xx, 408, network error, timeout                                        | yes, with exponential backoff and jitter (1 s × 2ⁿ); honours `retryDelay` up to 10 s | yes                                     | temporary error ("not a not-found result")                  |
| 404 (retired or unknown model)                                               | no                                                                                   | yes                                     | configuration error if every model 404s                     |
| 400 (invalid for this model, e.g. unsupported thinking level)                | no                                                                                   | yes, one try                            | configuration error                                         |
| 401 / 403 (key problem)                                                      | no                                                                                   | no; every model would fail the same way | configuration error                                         |
| `MAX_TOKENS`, empty text, other finish reason, invalid JSON, schema mismatch | no                                                                                   | yes                                     | temporary error                                             |
| Invented or missing citation                                                 | no                                                                                   | yes                                     | "couldn't produce an answer I could back up with citations" |
| `SAFETY`, `RECITATION`, `PROHIBITED_CONTENT`, blocked prompt                 | no                                                                                   | no                                      | "declined to answer"                                        |

**Limits:**

- The primary gets 1 retry and the fallback gets 2, so at most 5 calls.
- Each attempt times out after 15 s (`GEMINI_TIMEOUT_MS`), and the whole answer after 40 s (`GEMINI_DEADLINE_MS`).
- A same-model retry only happens if a full attempt still fits before the deadline. Otherwise the remaining time goes to the next model.
- The SDK's built-in retry layer is explicitly disabled (`retryOptions: undefined`), so retries are counted in one place only.

**Circuit breaker (`ai/circuit-breaker.ts`).** Without one, an exhausted free-tier quota made every question spend up to the full 40 s deadline on calls that couldn't succeed, and a follow-up (rewrite + answer) twice that. Now each model has a breaker:

- It opens at once, for as long as Gemini asks (capped at 10 minutes), when a 429 asks for a wait longer than we'd retry (10 s). It also opens for 30 s after 3 transient failures (429/5xx/timeout) in a row, counted across requests.
- While it's open the model is skipped and the fallback is used. If every model is open, no call is made: the turn fails at once as temporary (`rate_limited`, retryable).
- After the cool-down, calls go through again. The failure count only resets on a success, so a failed probe re-opens it straight away.
- Content problems (an unverifiable answer, invalid JSON) don't count: the model is reachable.
- Query embeddings have their own breaker. While it's open, a question isn't embedded and searches by keyword only. It opens on a long 429 cool-down seen by either questions or document batches (they share a quota), or after 3 failed questions in a row.
- State is per process. With one API instance (the Render setup) that's the whole picture. With several, each learns about an outage on its own, which only costs a few extra failed calls.

We didn't add a fixed requests-per-minute budget for the chat models: their free-tier limits are per key and change without notice, and the breaker reacts to the limits Gemini actually enforces.

## Retrieval failure versus generation failure

- **No relevant chunks** (no vector similarity ≥ `RETRIEVAL_MIN_SIMILARITY`, and no keyword match with similarity ≥ `RETRIEVAL_KEYWORD_MIN_SIMILARITY`): abstain **without calling Gemini**.
- **The only model "no-answer"** is a reply that finished with `STOP`, passed the schema, and set `coverage: "none"`.
- **Any embedder or model failure** is returned as `failed`, with a message that explicitly says it isn't a "not found" result.

**Similarity floor of 0.62.** This comes from real `gemini-embedding-001` scores at 768 dimensions:

| Question type                                         | Best similarity |
| ----------------------------------------------------- | --------------- |
| on-topic                                              | 0.69–0.74       |
| related but not covered ("pension", "work from home") | 0.58–0.59       |
| off-topic                                             | 0.49–0.51       |

The floor sits above the "related" band. Those questions are answered by the model refusing anyway, so the floor mainly saves a call. To be re-checked with the evaluation set.

**Keyword-only floor (`RETRIEVAL_KEYWORD_MIN_SIMILARITY`, 0.5).** Keyword search ORs every term, so any chunk sharing one word with the question used to qualify, whatever its similarity. The vector floor then did almost nothing: in the evaluation, moving it from 0.55 to 0.70 changed nothing. Keyword-only chunks also tied in rank with the best vector hit, taking top-k places. Now a chunk found only by keyword must reach a lower floor of its own. Exact codes and numbers still get through, since a chunk containing the exact term is rarely below 0.5, but a chunk sharing only "policy" with an unrelated question doesn't. When similarity is unknown (the query couldn't be embedded, or the chunk came from another embedding model), the keyword decides alone, as before. The evaluation sweeps this floor too ("Keyword-only floor" in `eval/results/latest.md`). On our corpus, 0.55 would stop twice as many unanswerable questions before the model, but at 0.60 one answerable question already loses its source, so 0.5 keeps a margin.

**Embedding model per version.** `document_versions.embedding_model` records the model that produced a version's vectors, and vector search only compares vectors from the configured `GEMINI_EMBED_MODEL`. Changing the model used to mix two vector spaces silently. Now older documents are found by keyword until re-uploaded, and the API logs how many there are at startup. A retried ingestion only reuses stored chunks from the same model. `EMBED_DIM` must equal the column size (768) or the API refuses to start: any other value used to fail every insert and every search.

## Validation

- The reply schema is one zod schema. It's converted to JSON Schema for Gemini's `responseJsonSchema` (Gemini accepted it in live runs), and the same schema validates the reply. Gemini silently drops some constraints, so validating ourselves is required.
- Citations: every `[n]` must be a source we actually sent (1…k), and an answer whose coverage is `full` or `partial` must cite at least one source. A reply that fails either check goes to the fallback model and is never returned to the user.
- Quotes: each cited source needs a quote found word for word in it, and each part of a quote (split at "…") must be **at least two words**. A one-word quote like "days" is in almost every source, so it backed nothing.
- **Figures:** every number in the answer must appear in a source it's attributed to: the sources its sentence cites, or, for an uncited sentence or table row, any source the answer cites. Figures from the question are allowed ("someone with 4 years of service"), and so are figures in a source's title or section. "2,000" and "2000" match. Before this, "You get 40 days [1]" passed with a real quote from a source saying 25. The cost: the model can't do arithmetic ("how many more days after 6 years?"); such an answer is rejected, and the user sees the passages instead. The prompt says so.
- **Uncited claims:** in a `full` answer, no line may state anything (4+ words) after its last citation. One citation may cover a paragraph, and lead-ins ("The allowances are:"), headings and table rows are exempt. `partial` answers are exempt, because they have to say what the sources don't cover. This catches an invented sentence added after a cited one. A text-only claim inside a cited paragraph still can't be checked without a second model call (an entailment check), which we judged not worth the quota.
- Validation errors carry source ids and counts only, never content, so the Gemini client logs which rule rejected a reply.

## Partial answers

The reply is `{answer, coverage: full | partial | none}`, with `answer` first so the model writes from the sources before judging coverage. The first version used a yes/no `answerable` flag. In live runs it abstained on "What is the meal cap in London?" even though the policy states a general $65 daily allowance, and in one run the model quoted the $65 while still marking the question unanswerable. Now:

- `partial`: answer with what the sources say, cite it, and state what they don't cover ("the sources don't name a London-specific cap; the daily allowance is $65 [1]").
- `none`: nothing in the sources helps, so abstain.

This doesn't loosen grounding: citations are still required and checked, and the planted-injection check still passes. There is some variance on borderline questions. "Hotel cap in Paris?" (the general rule is "$180 in most cities") was answered once and declined once. A refusal there is cautious, not wrong. The evaluation set will measure it.

## Conversations

- **Follow-ups** are rewritten into a standalone question (one small call, 512-token budget, minimal thinking) from the last 6 turns, counting only questions and answered replies. Retrieval and the answer then see only the standalone question, never the raw history, so earlier answers can't smuggle unsourced claims into a new answer.
- **If the rewrite fails**, the turn fails as temporary. Falling back to the raw follow-up ("and what about meals?") would often retrieve nothing and wrongly say the documents don't cover it.
- **No token streaming.** An answer is only shown after its citations are checked, so streaming tokens would show text that might then be withdrawn. A typical turn takes 1–4 s; the UI shows a pending state.
- **Rate limit:** `CHAT_RATE_LIMIT` questions per account per minute (default 10). A turn can make up to 2 × 5 model calls in the worst case, and the free tier has per-minute quotas.

## Evaluation and the similarity floor

`npm run eval` (`apps/api/eval`) uploads a generated corpus through the real API and asks 34 questions against real Gemini. The corpus is a 4-page PDF with tables, a DOCX contract, a Markdown travel policy that contradicts itself, a price list in two versions, a TXT file with a planted injection, and an unrelated recipe. The committed result is in `apps/api/eval/results/latest.md`.

| Metric                                   | Run 1              | Run 2 (committed) |
| ---------------------------------------- | ------------------ | ----------------- |
| Answerable questions answered correctly  | 91% (21/23)        | 100% (23/23)      |
| Citations on the right document and page | 100%               | 100%              |
| Unanswerable questions declined          | 100% (9/9)         | 100% (9/9)        |
| Hallucinations / false abstentions       | 0 / 0              | 0 / 0             |
| Generation errors                        | 2 (Gemini 503/429) | 0                 |
| Latency p50 / p90                        | 8.0 s / 11.6 s     | 1.7 s / 2.1 s     |

What this shows:

- **Run 1's two misses were free-tier outages, not wrong answers.** They were shown as "temporary, try again", which is the intended behaviour. The latency difference comes from the same outages: an embedding call takes about 0.5 s, and run 1's slow turns were spent waiting on 503 retries. Run 2 needed no retries or fallback model at all.
- **The similarity floor barely matters for quality.** The sweep from 0.55 to 0.70 is flat: every answerable question still reaches its source, and only 2 of the 9 unanswerable questions are stopped before the model. That's because keyword matches bypass the floor, and most off-topic questions share a word with some document. **The model's `coverage: none` is the real guard**, and it declined all 9. The floor stays at 0.62, where it saves a model call on clearly unrelated questions without risking answerable ones.
- **Versions, conflicts and injection held:** v2 prices only, the conflicting London cap is reported as a conflict, and the planted instruction is ignored.
- **After the production-readiness review (2026-12-12)**, which added the keyword floor and the stricter citation checks, the committed run met a Gemini outage: 6 questions failed as temporary (HTTP 503/429/504; no citation rejections at all). Every other question passed, with 0 hallucinations and 0 wrong declines. The circuit breaker cut those failures to 3–10 s instead of the 30–40 s deadline. A run right after, deep in the same outage, failed 27 questions, most in about 0.5 s with no call made. Re-run on a quiet day for a clean baseline.
- **Limits:** 34 questions on documents we wrote ourselves is a smoke test, not a benchmark. Reviewers' documents (long, scanned, multi-column) will be harder. Every real bug should become a new case.

## Privacy note (free tier)

Google's terms let free-tier ("Unpaid Services") prompts and responses be used to improve Google products, and human reviewers may read them. Google advises against sending confidential data. That conflicts with the "my documents are private" requirement. It's acceptable for a demo with test documents, and it's listed as the top risk in the README. The fix is a paid key; no code change is needed. In the EEA, Switzerland and the UK, the paid-service terms apply even to free use.
