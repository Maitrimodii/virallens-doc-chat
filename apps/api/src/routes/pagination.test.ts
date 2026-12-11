import { describe, expect, it } from 'vitest';
import type { ChatMessage, ConversationSummary } from '@virallens/shared';
import { messages } from '../db/schema.js';
import { signUp, useTestApp } from '../test/harness.js';

const ctx = useTestApp();
type Agent = Awaited<ReturnType<typeof signUp>>['agent'];

/** A conversation of `n` exchanges, all stamped with the same millisecond. */
async function longChat(agent: Agent, userId: string, n: number): Promise<string> {
  const id = (await agent.post('/conversations').send({}).expect(201)).body.conversation.id;
  const at = new Date();
  for (let i = 0; i < n; i++) {
    await ctx.db.insert(messages).values([
      { conversationId: id, userId, role: 'user', content: `Q${i}`, createdAt: at },
      {
        conversationId: id,
        userId,
        role: 'assistant',
        content: `A${i}`,
        outcome: 'answered',
        createdAt: at,
      },
    ]);
  }
  return id;
}

describe('message paging', () => {
  it('opens on the latest page and scrolls back to the start, in order, without gaps', async () => {
    const { agent, user } = await signUp(ctx.app, 'pages@example.com');
    const id = await longChat(agent, user.id, 60); // 120 messages

    const first = (await agent.get(`/conversations/${id}`).expect(200)).body.conversation;
    expect(first.messages).toHaveLength(50);
    expect(first.messages.at(-1).content).toBe('A59');
    let all: ChatMessage[] = first.messages;
    let cursor: string | null = first.olderCursor;
    while (cursor) {
      const page = (
        await agent.get(`/conversations/${id}/messages`).query({ before: cursor }).expect(200)
      ).body;
      all = [...page.messages, ...all];
      cursor = page.olderCursor;
    }
    // Same timestamp throughout: the order must still be Q0, A0, Q1, A1, …
    expect(all.map((m) => m.content)).toEqual(
      Array.from({ length: 60 }, (_, i) => [`Q${i}`, `A${i}`]).flat(),
    );
  });

  it('has no cursor when everything fits on one page', async () => {
    const { agent, user } = await signUp(ctx.app, 'short@example.com');
    const id = await longChat(agent, user.id, 3);
    const detail = (await agent.get(`/conversations/${id}`).expect(200)).body.conversation;
    expect(detail.messages).toHaveLength(6);
    expect(detail.olderCursor).toBeNull();
  });

  it("rejects a malformed cursor, and hides another user's conversation", async () => {
    const a = await signUp(ctx.app, 'a@example.com');
    const b = await signUp(ctx.app, 'b@example.com');
    const id = await longChat(a.agent, a.user.id, 30);
    await a.agent.get(`/conversations/${id}/messages`).query({ before: 'abc' }).expect(400);
    await a.agent.get(`/conversations/${id}/messages`).query({ limit: 1000 }).expect(400);
    await b.agent.get(`/conversations/${id}/messages`).expect(404);
    await b.agent.get(`/conversations/${id}/messages`).query({ before: '999999' }).expect(404);
  });
});

describe('conversation list paging', () => {
  it('pages through every conversation, most recent first', async () => {
    const { agent } = await signUp(ctx.app, 'many@example.com');
    const created: string[] = [];
    for (let i = 0; i < 35; i++)
      created.push(
        (
          await agent
            .post('/conversations')
            .send({ title: `Chat ${i}` })
            .expect(201)
        ).body.conversation.id,
      );

    const first = (await agent.get('/conversations').expect(200)).body;
    expect(first.conversations).toHaveLength(30);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = (
      await agent.get('/conversations').query({ before: first.nextCursor }).expect(200)
    ).body;
    expect(second.nextCursor).toBeNull();
    const ids = [...first.conversations, ...second.conversations].map(
      (c: ConversationSummary) => c.id,
    );
    expect(ids).toEqual([...created].reverse());

    await agent.get('/conversations').query({ before: 'not-a-cursor' }).expect(400);
  });
});
