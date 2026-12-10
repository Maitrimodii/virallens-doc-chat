import { describe, expect, it } from 'vitest';
import { signUp, useTestApp } from '../test/harness.js';

const ctx = useTestApp({ uploadRateLimit: 2 });

describe('upload rate limit', () => {
  it('counts new documents and new versions per account', async () => {
    const a = await signUp(ctx.app, 'a@example.com');
    const b = await signUp(ctx.app, 'b@example.com');
    const file = () => Buffer.from('# Notes\n\nSome text.');

    const doc = (await a.agent.post('/documents').attach('file', file(), 'a.md').expect(202)).body
      .document.id;
    await a.agent
      .post(`/documents/${doc}/versions`)
      .attach('file', Buffer.from('# Notes\n\nRevised text.'), 'a.md')
      .expect(202);
    const limited = await a.agent.post('/documents').attach('file', file(), 'b.md');
    expect(limited.status).toBe(429);
    expect(limited.body.error).toMatch(/Upload limit/);
    expect(ctx.enqueued).toHaveLength(2);

    // Another account on the same IP is unaffected.
    await b.agent.post('/documents').attach('file', file(), 'c.md').expect(202);
  });
});
