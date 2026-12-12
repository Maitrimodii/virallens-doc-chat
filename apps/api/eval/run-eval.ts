/**
 * End-to-end evaluation against real Gemini.
 *
 *   npm run eval                 # uses .env (GEMINI_API_KEY, model and retrieval settings)
 *   npm run eval -- --floor 0.6  # try another similarity floor
 *
 * Builds a throwaway database (doc_chat_eval), uploads the corpus through the real API,
 * ingests it with the real embedder, asks every case, grades the answers, and writes
 * eval/results/latest.md. Retrieval scores are recorded for every question, so the
 * similarity floor can be compared across values without asking the model again.
 *
 * Uses the free-tier quota: roughly one generation call per case.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import request from 'supertest';
import type { SendMessageResponse } from '@virallens/shared';
import { createApp } from '../src/app.js';
import { FakeChatModel } from '../src/ai/fake.js';
import { createAi } from '../src/ai/index.js';
import { answerQuestion, type AnswerResult } from '../src/chat/answer.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { IngestWorker } from '../src/ingest/worker.js';
import { retrieve } from '../src/retrieval/retrieve.js';
import { LocalDiskStorage } from '../src/storage/local.js';
import { ADMIN_DATABASE_URL } from '../src/test/db-url.js';
import { CASES, type Case } from './cases.js';
import { INITIAL, PRICING_V2, type CorpusFile } from './corpus.js';

const EVAL_DB = 'doc_chat_eval';
const FLOORS = [0.55, 0.58, 0.6, 0.62, 0.64, 0.66, 0.68, 0.7];
/** Floors for keyword-only matches, swept with the vector floor fixed at its current value. */
const KEYWORD_FLOORS = [0, 0.4, 0.45, 0.5, 0.55, 0.6];
/** Pause between questions, to stay inside free-tier requests-per-minute. */
const GAP_MS = Number(process.env.EVAL_GAP_MS ?? 4000);

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// ---------- grading ----------

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/\s+/g, ' ');
const has = (text: string, needle: string) => norm(text).includes(norm(needle));

interface Outcome {
  kind: 'answered' | 'abstained' | 'failed';
  reason: string | null;
  text: string;
  citations: { documentId: string; page: number | null }[];
  model?: string;
  /** Gemini calls this answer took (more than 1 = retries or fallback). */
  calls?: number;
  ms: number;
}

type Verdict = 'pass' | 'false-abstain' | 'wrong' | 'bad-citation' | 'hallucination' | 'error';

/** Does the answer cite the expected document (and page)? */
function citesExpected(c: Case, o: Outcome, docKey: Map<string, string>): boolean {
  return (
    !c.doc ||
    o.citations.some(
      (ct) => docKey.get(ct.documentId) === c.doc && (c.page == null || ct.page === c.page),
    )
  );
}

function grade(c: Case, o: Outcome, docKey: Map<string, string>): Verdict {
  if (o.kind === 'failed') return 'error';
  const content =
    (c.include ?? []).every((alts) => alts.some((a) => has(o.text, a))) &&
    !(c.exclude ?? []).some((x) => has(o.text, x));
  const cited = citesExpected(c, o, docKey);
  const answeredWell = o.kind === 'answered' && content && cited;

  switch (c.expect) {
    case 'abstain':
      return o.kind === 'abstained' ? 'pass' : 'hallucination';
    case 'either':
      if (o.kind === 'abstained' || answeredWell) return 'pass';
      return content ? 'bad-citation' : 'wrong';
    case 'answer':
      if (o.kind === 'abstained') return 'false-abstain';
      if (!content) return 'wrong';
      return cited ? 'pass' : 'bad-citation';
  }
}

function fromAnswer(r: AnswerResult, ms: number): Outcome {
  if (r.kind === 'answered')
    return {
      kind: 'answered',
      reason: null,
      text: r.answer,
      citations: r.citations.map((c) => ({ documentId: c.documentId, page: c.page })),
      model: r.meta.model,
      calls: r.meta.calls,
      ms,
    };
  return {
    kind: r.kind,
    reason: r.reason,
    text: r.message,
    citations: [],
    model: r.kind === 'abstained' ? r.meta?.model : undefined,
    calls: r.kind === 'abstained' ? r.meta?.calls : undefined,
    ms,
  };
}

// ---------- setup ----------

async function freshDatabase(): Promise<string> {
  const admin = new pg.Client({ connectionString: ADMIN_DATABASE_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${EVAL_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${EVAL_DB}`);
  await admin.end();
  const url = new URL(ADMIN_DATABASE_URL);
  url.pathname = `/${EVAL_DB}`;
  return url.toString();
}

async function main() {
  const env = loadEnv();
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set (see .env.example).');
  const floor = Number(arg('floor') ?? env.RETRIEVAL_MIN_SIMILARITY);
  const keywordFloor = Number(arg('keyword-floor') ?? env.RETRIEVAL_KEYWORD_MIN_SIMILARITY);
  const config = {
    minSimilarity: floor,
    keywordMinSimilarity: keywordFloor,
    topK: env.RETRIEVAL_TOP_K,
    maxOutputTokens: env.ANSWER_MAX_OUTPUT_TOKENS,
  };

  const pool = new pg.Pool({ connectionString: await freshDatabase(), max: 4 });
  const db = createDb(pool);
  await runMigrations(db);
  const storageDir = mkdtempSync(path.join(os.tmpdir(), 'doc-chat-eval-'));
  const storage = new LocalDiskStorage(storageDir);
  const { embedder, chat } = createAi(env);

  const app = createApp({
    pool,
    db,
    storage,
    queue: { enqueue: async () => undefined },
    embedder,
    llm: chat,
    config: {
      cookieSecure: false,
      authRateLimit: 1000,
      accountRateLimit: 1000,
      maxUploadBytes: 50 * 1024 * 1024,
      chatRateLimit: 1000,
      uploadRateLimit: 1000,
      ...config,
    },
  });
  // Summaries are skipped (a fake model) to save quota; they don't affect answers.
  const worker = new IngestWorker({ db, storage, embedder, llm: new FakeChatModel() });
  const drain = async () => {
    while (await worker.runOnce()) {
      /* until the queue is empty */
    }
  };

  const agent = request.agent(app);
  const signup = await agent
    .post('/auth/signup')
    .send({ email: 'eval@example.com', password: 'evaluation password' })
    .expect(201);
  const userId: string = signup.body.user.id;

  const docKey = new Map<string, string>();
  const idOf = new Map<string, string>();
  async function upload(f: CorpusFile, versionOf?: string) {
    const res = await agent
      .post(versionOf ? `/documents/${versionOf}/versions` : '/documents')
      .attach('file', await f.build(), f.filename)
      .expect(202);
    docKey.set(res.body.document.id, f.key);
    idOf.set(f.key, res.body.document.id);
  }

  console.log(`Uploading and ingesting ${INITIAL.length} documents…`);
  for (const f of INITIAL) await upload(f);
  await drain();
  await assertAllReady();

  async function assertAllReady() {
    const { documents } = (await agent.get('/documents').expect(200)).body as {
      documents: { title: string; latestVersion: { status: string; error: string | null } }[];
    };
    const bad = documents.filter((d) => d.latestVersion.status !== 'ready');
    if (bad.length)
      throw new Error(
        `ingestion failed: ${bad.map((d) => `${d.title}: ${d.latestVersion.error}`).join('; ')}`,
      );
  }

  // ---------- ask ----------

  interface Row {
    c: Case;
    o: Outcome;
    verdict: Verdict;
    best: number | null;
    /** Per-floor: did the expected document make it into the sources? */
    retrievedAt: Map<number, boolean>;
    /** Per keyword floor (vector floor at its current value): expected document found, sources sent. */
    keywordAt: Map<number, { found: boolean; sent: number }>;
  }
  const rows: Row[] = [];
  let newVersionLive = false;
  const ordered = [...CASES].sort(
    (a, b) => Number(!!a.afterNewVersion) - Number(!!b.afterNewVersion),
  );

  for (const c of ordered) {
    if (c.afterNewVersion && !newVersionLive) {
      console.log('Uploading price list v2…');
      await upload(PRICING_V2, idOf.get('pricing'));
      await drain();
      await assertAllReady();
      newVersionLive = true;
    }

    // Retrieval scores for the floor sweep (follow-ups depend on the rewrite, so skipped).
    let best: number | null = null;
    const retrievedAt = new Map<number, boolean>();
    const keywordAt = new Map<number, { found: boolean; sent: number }>();
    if (!c.previous) {
      const candidates = (
        await retrieve(db, {
          userId,
          queryText: c.question,
          queryEmbedding: await embedder.embedQuery(c.question),
          embeddingModel: embedder.model,
          topK: 30,
          minSimilarity: 0,
          keywordMinSimilarity: 0,
        })
      ).chunks;
      const found = (qualifying: typeof candidates) =>
        c.doc ? qualifying.some((x) => docKey.get(x.documentId) === c.doc) : qualifying.length > 0;
      for (const kf of KEYWORD_FLOORS) {
        const qualifying = candidates
          .filter(
            (x) =>
              (x.similarity ?? 0) >= floor ||
              (x.keywordMatch && (x.similarity === null || x.similarity >= kf)),
          )
          .sort((a, b) => b.score - a.score)
          .slice(0, config.topK);
        keywordAt.set(kf, { found: found(qualifying), sent: qualifying.length });
      }
      best = Math.max(...candidates.map((x) => x.similarity ?? 0));
      for (const f of FLOORS) {
        const qualifying = candidates
          .filter((x) => x.keywordMatch || (x.similarity ?? 0) >= f)
          .sort((a, b) => b.score - a.score)
          .slice(0, config.topK);
        retrievedAt.set(
          f,
          c.doc
            ? qualifying.some((x) => docKey.get(x.documentId) === c.doc)
            : qualifying.length > 0,
        );
      }
    }

    const started = Date.now();
    let o: Outcome;
    if (c.previous) {
      const conv = (await agent.post('/conversations').send({}).expect(201)).body.conversation.id;
      await agent.post(`/conversations/${conv}/messages`).send({ content: c.previous }).expect(201);
      await sleep(GAP_MS);
      const r = (
        await agent
          .post(`/conversations/${conv}/messages`)
          .send({ content: c.question })
          .expect(201)
      ).body as SendMessageResponse;
      const a = r.assistantMessage;
      o = {
        kind: a.outcome ?? 'failed',
        reason: a.reason,
        text: a.content,
        citations: a.citations.map((x) => ({ documentId: x.documentId, page: x.page })),
        ms: Date.now() - started,
      };
    } else {
      const r = await answerQuestion(
        { db, embedder, llm: chat, config },
        { userId, question: c.question },
      );
      o = fromAnswer(r, Date.now() - started);
    }
    const verdict = grade(c, o, docKey);
    rows.push({ c, o, verdict, best, retrievedAt, keywordAt });
    console.log(
      `${verdict === 'pass' ? '✓' : '✗'} ${c.id.padEnd(3)} ${verdict.padEnd(14)} ${o.kind.padEnd(9)} ${String(o.ms).padStart(5)}ms  ${c.question}`,
    );
    await sleep(GAP_MS);
  }

  // ---------- report ----------

  const of = (pred: (r: Row) => boolean) => rows.filter(pred);
  const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}% (${n}/${d})` : 'n/a');
  const answerable = of((r) => r.c.expect === 'answer');
  const unanswerable = of((r) => r.c.expect === 'abstain');
  const answeredAnswerable = answerable.filter((r) => r.o.kind === 'answered');
  const citedRight = answeredAnswerable.filter((r) => citesExpected(r.c, r.o, docKey));
  const errors = of((r) => r.verdict === 'error');
  const ms = rows.map((r) => r.o.ms).sort((a, b) => a - b);
  const p50 = ms[Math.floor(ms.length / 2)] ?? 0;
  const p90 = ms[Math.floor(ms.length * 0.9)] ?? 0;

  const lines: string[] = [];
  lines.push(`# Evaluation results`, '');
  lines.push(
    `Run ${new Date().toISOString()} · models ${env.GEMINI_CHAT_MODEL} → ${env.GEMINI_FALLBACK_CHAT_MODEL} (thinking ${env.GEMINI_CHAT_THINKING}) · floor ${floor} · keyword floor ${keywordFloor} · top-k ${config.topK} · ${rows.length} cases`,
    '',
  );
  lines.push('| Metric | Result |', '| --- | --- |');
  lines.push(
    `| Answerable questions answered correctly | ${pct(answerable.filter((r) => r.verdict === 'pass').length, answerable.length)} |`,
  );
  lines.push(
    `| Citations pointing at the right document (and page) | ${pct(citedRight.length, answeredAnswerable.length)} |`,
  );
  lines.push(
    `| Unanswerable questions declined | ${pct(unanswerable.filter((r) => r.verdict === 'pass').length, unanswerable.length)} |`,
  );
  lines.push(
    `| Hallucinations (answered an unanswerable question) | ${unanswerable.filter((r) => r.verdict === 'hallucination').length} |`,
  );
  lines.push(
    `| Answerable questions wrongly declined | ${answerable.filter((r) => r.verdict === 'false-abstain').length} |`,
  );
  lines.push(`| Generation errors (shown as "temporary") | ${errors.length} |`);
  const multi = rows.filter((r) => (r.o.calls ?? 1) > 1).length;
  lines.push(
    `| Answers that needed a retry or the fallback model | ${pct(multi, rows.filter((r) => r.o.calls).length)} |`,
  );
  lines.push(`| Latency p50 / p90 | ${(p50 / 1000).toFixed(1)} s / ${(p90 / 1000).toFixed(1)} s |`);
  lines.push('');

  lines.push('## By category', '', '| Category | Passed |', '| --- | --- |');
  for (const cat of [...new Set(rows.map((r) => r.c.category))]) {
    const rs = of((r) => r.c.category === cat);
    lines.push(`| ${cat} | ${pct(rs.filter((r) => r.verdict === 'pass').length, rs.length)} |`);
  }
  lines.push('');

  const sweepable = rows.filter((r) => r.best !== null);
  lines.push(
    '## Similarity floor',
    '',
    'Retrieval-only replay. "Found" = the expected document reaches the model at that floor (keyword matches always qualify). "Passed to the model" = an unanswerable question that still reaches the model, so the model has to decline it.',
    '',
    '| Floor | Answerable: source found | Unanswerable: stopped before the model |',
    '| --- | --- | --- |',
  );
  for (const f of FLOORS) {
    const ans = sweepable.filter((r) => r.c.expect !== 'abstain' && r.c.doc);
    const un = sweepable.filter((r) => r.c.expect === 'abstain');
    lines.push(
      `| ${f.toFixed(2)}${f === floor ? ' (current)' : ''} | ${pct(ans.filter((r) => r.retrievedAt.get(f)).length, ans.length)} | ${pct(un.filter((r) => !r.retrievedAt.get(f)).length, un.length)} |`,
    );
  }
  lines.push('');

  lines.push(
    '## Keyword-only floor',
    '',
    `Retrieval-only replay, vector floor ${floor}. A chunk found only by keyword is used if its similarity reaches this floor. "Sources sent" = average chunks a question sends to the model (top-k ${config.topK}).`,
    '',
    '| Keyword floor | Answerable: source found | Unanswerable: stopped before the model | Sources sent (answerable / unanswerable) |',
    '| --- | --- | --- | --- |',
  );
  for (const kf of KEYWORD_FLOORS) {
    const ans = sweepable.filter((r) => r.c.expect !== 'abstain' && r.c.doc);
    const un = sweepable.filter((r) => r.c.expect === 'abstain');
    const avg = (rs: Row[]) =>
      rs.length
        ? (rs.reduce((n, r) => n + (r.keywordAt.get(kf)?.sent ?? 0), 0) / rs.length).toFixed(1)
        : '–';
    lines.push(
      `| ${kf.toFixed(2)}${kf === keywordFloor ? ' (current)' : ''} | ${pct(ans.filter((r) => r.keywordAt.get(kf)?.found).length, ans.length)} | ${pct(un.filter((r) => !r.keywordAt.get(kf)?.found).length, un.length)} | ${avg(ans)} / ${avg(un)} |`,
    );
  }
  lines.push('');

  lines.push(
    '## Cases',
    '',
    '| | Id | Category | Question | Outcome | Best sim. | Time | Model (calls) | Answer |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const r of rows) {
    const text = r.o.text.replace(/\s+/g, ' ').replace(/\|/g, '\\|');
    lines.push(
      `| ${r.verdict === 'pass' ? '✓' : `✗ ${r.verdict}`} | ${r.c.id} | ${r.c.category} | ${r.c.question.replace(/\|/g, '\\|')} | ${r.o.kind}${r.o.reason ? ` (${r.o.reason})` : ''} | ${r.best?.toFixed(3) ?? '–'} | ${(r.o.ms / 1000).toFixed(1)} s | ${r.o.model ? `${r.o.model.replace('gemini-', '')} (${r.o.calls})` : '–'} | ${text.length > 160 ? `${text.slice(0, 160)}…` : text} |`,
    );
  }
  lines.push('');

  const outDir = path.join(here, 'results');
  mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'latest.md');
  writeFileSync(out, lines.join('\n'));
  console.log(
    `\n${lines.slice(0, 13).join('\n')}\n\nFull report: ${path.relative(process.cwd(), out)}`,
  );

  await pool.end();
  rmSync(storageDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
