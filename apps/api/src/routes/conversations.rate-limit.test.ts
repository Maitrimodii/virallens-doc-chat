import { describe, expect, it } from 'vitest';
import { signUp, useTestApp } from '../test/harness.js';

const ctx = useTestApp({ chatRateLimit: 2 });

describe('chat rate limit', () => {
  it('limits questions per account, not per conversation or IP', async () => {
    const a = await signUp(ctx.app, 'a@example.com');
    const b = await signUp(ctx.app, 'b@example.com');
    const one = (await a.agent.post('/conversations').send({}).expect(201)).body.conversation.id;
    const two = (await a.agent.post('/conversations').send({}).expect(201)).body.conversation.id;

    await a.agent.post(`/conversations/${one}/messages`).send({ content: 'hi' }).expect(201);
    await a.agent.post(`/conversations/${two}/messages`).send({ content: 'hi' }).expect(201);
    const limited = await a.agent.post(`/conversations/${one}/messages`).send({ content: 'hi' });
    expect(limited.status).toBe(429);
    expect(limited.body.error).toMatch(/too quickly/);

    // Same IP, different account: unaffected.
    const chatB = (await b.agent.post('/conversations').send({}).expect(201)).body.conversation.id;
    await b.agent.post(`/conversations/${chatB}/messages`).send({ content: 'hi' }).expect(201);
  });
});
