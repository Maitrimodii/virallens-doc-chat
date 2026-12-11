import { ApiError, type EmbedContentParameters } from '@google/genai';
import { describe, expect, it } from 'vitest';
import { GeminiEmbedder } from './gemini.js';
import { TransientAiError } from './types.js';

const DIM = 4;
const vectors = (n: number) => ({
  embeddings: Array.from({ length: n }, () => ({ values: [1, 0, 0, 0] })),
});
const timeoutError = () =>
  Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });

function harness(steps: (Error | 'ok')[]) {
  const calls: EmbedContentParameters[] = [];
  const sleeps: number[] = [];
  const embedder = new GeminiEmbedder({
    apiKey: 'test',
    embedModel: 'embed',
    dimensions: DIM,
    embedTokensPerMinute: 1_000_000,
    sleep: async (ms) => void sleeps.push(ms),
    embed: async (params) => {
      calls.push(params);
      const step = steps.shift() ?? 'ok';
      if (step instanceof Error) throw step;
      return vectors((params.contents as string[]).length);
    },
  });
  return { embedder, calls, sleeps };
}

describe('GeminiEmbedder', () => {
  it('sends a timeout with every request', async () => {
    const { embedder, calls } = harness([]);
    await embedder.embedDocuments(['a', 'b']);
    await embedder.embedQuery('q');
    expect(calls.map((c) => c.config?.httpOptions?.timeout)).toEqual([60_000, 10_000]);
  });

  it('retries a timed-out document batch', async () => {
    const { embedder, calls } = harness([timeoutError(), 'ok']);
    expect(await embedder.embedDocuments(['a'])).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it('gives up on a question quickly instead of waiting out rate limits', async () => {
    const limited = () => new ApiError({ status: 429, message: 'retryDelay": "40s"' });
    const { embedder, calls, sleeps } = harness([limited(), limited(), limited(), limited()]);
    await expect(embedder.embedQuery('q')).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(3); // 1 + 2 retries
    expect(Math.max(...sleeps)).toBeLessThanOrEqual(5_000); // not the 40s Gemini suggested
  });
});
