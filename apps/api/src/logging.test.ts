import { describe, expect, it } from 'vitest';

// Capture every log line, at info level, before anything imports the logger.
process.env.LOG_CAPTURE = '1';
process.env.LOG_LEVEL = 'debug';
const { capturedLogs, logger } = await import('./logger.js');
const { sql } = await import('drizzle-orm');
const { signUp, useTestApp } = await import('./test/harness.js');
const { IngestWorker } = await import('./ingest/worker.js');
const { LocalDiskStorage } = await import('./storage/local.js');
const { FakeChatModel } = await import('./ai/fake.js');

const ctx = useTestApp();

/** CLAUDE.md invariant 6: no document text, prompts, answers, passwords or cookies in logs. */
describe('logs', () => {
  it('never contain passwords, session tokens, document text, questions or answers', async () => {
    const password = 'Pw-unique-7f3a9c';
    const { agent } = await signUp(ctx.app, 'logs@example.com', password);
    await agent.post('/auth/logout').expect(204);
    const login = await agent
      .post('/auth/login')
      .send({ email: 'logs@example.com', password })
      .expect(200);
    const token = /sid=([^;]+)/.exec(String(login.headers['set-cookie']))![1]!;

    const secret = 'The vault code is ZEBRA-QUOKKA-4471 and it is confidential.';
    await agent
      .post('/documents')
      .attach('file', Buffer.from(`# Vault\n\n${secret}`), 'vault.md')
      .expect(202);
    const summaries = new FakeChatModel().respondWith({
      summary: 'Summary mentions ZEBRA-QUOKKA-4471',
      suggestedQuestions: ['What is the ZEBRA code?'],
    });
    const worker = new IngestWorker({
      db: ctx.db,
      storage: new LocalDiskStorage(ctx.storageDir),
      embedder: ctx.embedder,
      llm: summaries,
    });
    while (await worker.runOnce()) {
      /* drain */
    }

    const conv = (await agent.post('/conversations').send({}).expect(201)).body.conversation.id;
    ctx.llm.respondWith({
      answer: 'The vault code is ZEBRA-QUOKKA-4471 [1].',
      coverage: 'full',
      quotes: [{ source: 1, quote: secret }],
    });
    const res = await agent
      .post(`/conversations/${conv}/messages`)
      .send({ content: 'What is the vault code, question-marker-91c2?' })
      .expect(201);
    expect(res.body.assistantMessage.outcome).toBe('answered');
    // A follow-up exercises the rewrite prompt too.
    ctx.llm.respondWith(
      { question: 'Is the vault code confidential, followup-marker-5d0e?' },
      {
        answer: 'Yes, it is confidential [1].',
        coverage: 'full',
        quotes: [{ source: 1, quote: 'it is confidential' }],
      },
    );
    await agent
      .post(`/conversations/${conv}/messages`)
      .send({ content: 'Is it confidential, followup-marker-5d0e?' })
      .expect(201);

    const all = capturedLogs!.join('\n');
    expect(capturedLogs!.length).toBeGreaterThan(5); // logging really happened
    for (const forbidden of [
      password,
      token,
      'ZEBRA-QUOKKA',
      'question-marker-91c2',
      'followup-marker-5d0e',
      'vault code',
    ]) {
      expect(all, `logs contain "${forbidden}"`).not.toContain(forbidden);
    }
  });

  it('never contain the web-to-API proxy secret', async () => {
    capturedLogs!.length = 0;
    const secret = 'proxy-secret-marker-6f1a-0000000000000000';
    const { default: request } = await import('supertest');
    await request(ctx.app).get('/auth/me').set('x-proxy-secret', secret);
    expect(capturedLogs!.length).toBeGreaterThan(0);
    expect(capturedLogs!.join('\n')).not.toContain(secret);
  });

  it('drop query values from database errors', async () => {
    // Drizzle puts every bound value in the error message, and pg quotes the bad value too.
    const secret = 'chunk-text-marker-3b8e';
    const err = await ctx.db.execute(sql`SELECT ${secret}::int`).catch((e: unknown) => e);
    expect(String(err)).toContain(secret); // the raw error really does carry it
    capturedLogs!.length = 0;
    logger.error({ err }, 'query failed');
    logger.warn({ err: new Error('outer', { cause: err }) }, 'wrapped');
    const all = capturedLogs!.join('\n');
    expect(all).not.toContain(secret);
    expect(all).toContain('22P02'); // the SQLSTATE survives, for debugging
  });

  it('keeps NUL characters out of the database', async () => {
    // The upload check only scans a text file's first 1 MB, so a later NUL can reach the
    // parser; Postgres would reject it, failing (and retrying) the chunk insert.
    const { parseDocument } = await import('./ingest/parsers/index.js');
    const parsed = await parseDocument(
      'text/markdown',
      Buffer.from('# No\u0000tes\n\nThe locker code is 7781.\u0000 Keep it safe.'),
    );
    expect(JSON.stringify(parsed.blocks)).not.toContain('\\u0000');
    expect(JSON.stringify(parsed.blocks)).toContain('Keep it safe');

    const { agent } = await signUp(ctx.app, 'nul@example.com');
    const conv = (await agent.post('/conversations').send({}).expect(201)).body.conversation.id;
    await agent
      .post(`/conversations/${conv}/messages`)
      .send({ content: 'What is the code?\u0000' })
      .expect(400);
  });
});
