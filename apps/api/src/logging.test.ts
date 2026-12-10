import { describe, expect, it } from 'vitest';

// Capture every log line, at info level, before anything imports the logger.
process.env.LOG_CAPTURE = '1';
process.env.LOG_LEVEL = 'debug';
const { capturedLogs } = await import('./logger.js');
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
    ctx.llm.respondWith({ answer: 'The vault code is ZEBRA-QUOKKA-4471 [1].', coverage: 'full' });
    const res = await agent
      .post(`/conversations/${conv}/messages`)
      .send({ content: 'What is the vault code, question-marker-91c2?' })
      .expect(201);
    expect(res.body.assistantMessage.outcome).toBe('answered');
    // A follow-up exercises the rewrite prompt too.
    ctx.llm.respondWith(
      { question: 'Is the vault code confidential, followup-marker-5d0e?' },
      { answer: 'Yes, it is confidential [1].', coverage: 'full' },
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
});
