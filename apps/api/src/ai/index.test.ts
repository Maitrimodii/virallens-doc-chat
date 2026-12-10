import { describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env.js';
import { GeminiChatModel } from './gemini-chat.js';
import { createAi } from './index.js';

describe('createAi', () => {
  it('passes the timeout, deadline and both models to the chat client', () => {
    const env = loadEnv({
      DATABASE_URL: 'postgres://x',
      GEMINI_API_KEY: 'test-key',
      GEMINI_TIMEOUT_MS: '12000',
      GEMINI_DEADLINE_MS: '33000',
    });
    const { chat } = createAi(env);
    expect(chat).toBeInstanceOf(GeminiChatModel);
    const opts = (chat as unknown as { opts: Record<string, unknown> }).opts;
    expect(opts).toMatchObject({
      timeoutMs: 12_000,
      deadlineMs: 33_000,
      models: [
        { id: 'gemini-3.5-flash-lite', thinking: 'minimal' },
        { id: 'gemini-3.6-flash', thinking: 'minimal' },
      ],
    });
  });
});
