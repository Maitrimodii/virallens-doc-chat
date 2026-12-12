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

function harness(steps: (Error | 'ok')[], tokensPerMinute = 1_000_000) {
  const calls: EmbedContentParameters[] = [];
  const sleeps: number[] = [];
  const embedder = new GeminiEmbedder({
    apiKey: 'test',
    embedModel: 'embed',
    dimensions: DIM,
    embedTokensPerMinute: tokensPerMinute,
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
    const limited = () => new ApiError({ status: 429, message: 'HTTP 429' });
    const { embedder, calls, sleeps } = harness([limited(), limited(), limited(), limited()]);
    await expect(embedder.embedQuery('q')).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(3); // 1 + 2 retries
    expect(Math.max(...sleeps)).toBeLessThanOrEqual(5_000);
  });

  it('a long quota cool-down stops the question at once, and later questions skip the call', async () => {
    const limited = () => new ApiError({ status: 429, message: 'retryDelay": "40s"' });
    const { embedder, calls, sleeps } = harness([limited(), 'ok']);
    await expect(embedder.embedQuery('q')).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
    // Cooling down: no call at all, so the answer falls back to keyword search immediately.
    await expect(embedder.embedQuery('q2')).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(1);
  });

  it('a quota cool-down seen while embedding documents pauses questions until a call succeeds', async () => {
    const limited = () => new ApiError({ status: 429, message: 'retryDelay": "30s"' });
    const { embedder, calls } = harness(Array.from({ length: 6 }, limited));
    await expect(embedder.embedDocuments(['a'])).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(6); // documents wait out rate limits: 1 + 5 retries
    await expect(embedder.embedQuery('q')).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(6); // the question didn't call

    await embedder.embedDocuments(['b']); // the quota is back
    await embedder.embedQuery('q');
    expect(calls).toHaveLength(8);
  });

  it('questions that keep failing pause embedding for a while', async () => {
    const down = () => new ApiError({ status: 503, message: 'overloaded' });
    const steps = Array.from({ length: 9 }, down);
    const { embedder, calls } = harness(steps);
    for (let i = 0; i < 3; i++)
      await expect(embedder.embedQuery('q')).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(9);
    await expect(embedder.embedQuery('q')).rejects.toBeInstanceOf(TransientAiError);
    expect(calls).toHaveLength(9); // skipped
  });

  it("doesn't make a question wait behind document batches", async () => {
    const { embedder, sleeps } = harness([], 100);
    await embedder.embedDocuments(['word '.repeat(400)]); // fills the 100-token window
    const started = Date.now();
    await embedder.embedQuery('When is rent due?');
    expect(Date.now() - started).toBeLessThan(1000); // the budget's own timer isn't faked
    expect(sleeps).toEqual([]);
  });
});
