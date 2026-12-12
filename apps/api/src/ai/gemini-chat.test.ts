import { ApiError, GenerateContentResponse, type GenerateContentParameters } from '@google/genai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { BreakerOptions } from './circuit-breaker.js';
import { GeminiChatModel, suggestedRetryDelayMs } from './gemini-chat.js';
import { GenerationError, type JsonRequest } from './types.js';

/** A real SDK response object, so `.text` behaves exactly as in production. */
function reply(opts: {
  text?: string;
  finish?: string;
  thoughts?: number;
  blockReason?: string;
}): GenerateContentResponse {
  return Object.assign(new GenerateContentResponse(), {
    candidates:
      opts.blockReason !== undefined
        ? []
        : [
            {
              content: {
                role: 'model',
                parts: opts.text === undefined ? [] : [{ text: opts.text }],
              },
              finishReason: opts.finish ?? 'STOP',
            },
          ],
    promptFeedback: opts.blockReason ? { blockReason: opts.blockReason } : undefined,
    usageMetadata: {
      promptTokenCount: 500,
      candidatesTokenCount: 40,
      thoughtsTokenCount: opts.thoughts ?? 0,
      totalTokenCount: 540,
    },
    modelVersion: 'test',
  });
}
const ok = (data: unknown) => reply({ text: JSON.stringify(data) });
const apiError = (status: number, message = `HTTP ${status}`) => new ApiError({ status, message });

type Step = GenerateContentResponse | Error;

/** Scripted transport: steps per model id, consumed in order. Records every call. */
function harness(
  script: Record<string, Step[]>,
  opts: { finalRetries?: number; primaryRetries?: number; breaker?: BreakerOptions } = {},
) {
  const calls: GenerateContentParameters[] = [];
  const sleeps: number[] = [];
  const model = new GeminiChatModel({
    models: [
      { id: 'primary', thinking: 'minimal' },
      { id: 'fallback', thinking: 'minimal' },
    ],
    timeoutMs: 12_345,
    ...opts,
    random: () => 0.5,
    sleep: async (ms) => void sleeps.push(ms),
    generate: async (params) => {
      calls.push(params);
      const step = script[params.model]?.shift();
      if (!step) throw new Error(`unexpected call to ${params.model}`);
      if (step instanceof Error) throw step;
      return step;
    },
  });
  const order = () => calls.map((c) => c.model);
  return { model, calls, sleeps, order };
}

const schema = z.object({ answerable: z.boolean(), answer: z.string() });
const request = (
  extra: Partial<JsonRequest<z.infer<typeof schema>>> = {},
): JsonRequest<z.infer<typeof schema>> => ({
  purpose: 'test',
  system: 'sys',
  prompt: 'prompt',
  schema,
  maxOutputTokens: 2048,
  ...extra,
});
const good = { answerable: true, answer: 'Rent is $1,200 [1].' };

async function failureOf(p: Promise<unknown>): Promise<GenerationError> {
  const err = await p.then(
    () => {
      throw new Error('expected a GenerationError');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(GenerationError);
  return err as GenerationError;
}

describe('GeminiChatModel request', () => {
  it('sends thinking level, output budget, JSON schema and timeout; no temperature, no SDK retries', async () => {
    const h = harness({ primary: [ok(good)] });
    const res = await h.model.generateJson(request());

    expect(res.data).toEqual(good);
    expect(res.meta).toMatchObject({
      model: 'primary',
      finishReason: 'STOP',
      calls: 1,
      fallbackUsed: false,
    });
    expect(res.meta.usage).toEqual({ prompt: 500, output: 40, thoughts: 0, total: 540 });

    const config = h.calls[0]!.config!;
    expect(config.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(config.maxOutputTokens).toBe(2048);
    expect(config.responseMimeType).toBe('application/json');
    expect(config.responseJsonSchema).toMatchObject({
      type: 'object',
      properties: { answerable: { type: 'boolean' }, answer: { type: 'string' } },
      required: ['answerable', 'answer'],
    });
    expect(config.responseJsonSchema).not.toHaveProperty('$schema');
    expect(config).not.toHaveProperty('temperature');
    expect(config.httpOptions).toEqual({ timeout: 12_345, retryOptions: undefined });
  });
});

describe('model unavailability and fallback', () => {
  it('404 (retired model): no retry on that model, falls back once and succeeds', async () => {
    const h = harness({ primary: [apiError(404)], fallback: [ok(good)] });
    const res = await h.model.generateJson(request());
    expect(h.order()).toEqual(['primary', 'fallback']);
    expect(h.sleeps).toEqual([]);
    expect(res.meta).toMatchObject({ model: 'fallback', fallbackUsed: true, calls: 2 });
  });

  it('503: retries the primary with backoff, then falls back and succeeds', async () => {
    const h = harness({ primary: [apiError(503), apiError(503)], fallback: [ok(good)] });
    const res = await h.model.generateJson(request());
    expect(h.order()).toEqual(['primary', 'primary', 'fallback']);
    expect(h.sleeps).toEqual([1000]); // 1s × 2^0 × (0.5 + jitter 0.5)
    expect(res.meta).toMatchObject({ model: 'fallback', fallbackUsed: true, calls: 3 });
  });

  it('503 then success on the same model: no fallback needed', async () => {
    const h = harness({ primary: [apiError(503), ok(good)] });
    const res = await h.model.generateJson(request());
    expect(res.meta).toMatchObject({ model: 'primary', fallbackUsed: false, calls: 2 });
  });

  it('retries are bounded: persistent 503 everywhere ends as a retryable "unavailable" error', async () => {
    const h = harness({
      primary: [apiError(503), apiError(503)],
      fallback: [apiError(503), apiError(503), apiError(503)],
    });
    const err = await failureOf(h.model.generateJson(request()));
    expect(err.kind).toBe('unavailable');
    expect(err.retryable).toBe(true);
    expect(h.calls).toHaveLength(5); // 1 + 1 retry on primary, 1 + 2 retries on fallback
    expect(h.sleeps).toEqual([1000, 1000, 2000]);
  });

  it('429 honours the server-suggested delay', async () => {
    const h = harness({ primary: [apiError(429, '{"retryDelay": "3s"}'), ok(good)] });
    await h.model.generateJson(request());
    expect(h.sleeps).toEqual([3000]);
  });

  it('429 with a long cool-down falls back instead of waiting', async () => {
    const h = harness({ primary: [apiError(429, 'Please retry in 45.2s')], fallback: [ok(good)] });
    const res = await h.model.generateJson(request());
    expect(h.sleeps).toEqual([]);
    expect(res.meta.model).toBe('fallback');
  });

  it('network errors and timeouts count as transient', async () => {
    const h = harness({ primary: [new TypeError('fetch failed'), ok(good)] });
    const res = await h.model.generateJson(request());
    expect(res.meta.calls).toBe(2);
  });

  it('400 (e.g. a thinking level the model rejects) is not retried; the fallback still answers', async () => {
    const h = harness({
      primary: [apiError(400, 'thinking level MINIMAL is not supported')],
      fallback: [ok(good)],
    });
    const res = await h.model.generateJson(request());
    expect(h.order()).toEqual(['primary', 'fallback']);
    expect(res.meta.fallbackUsed).toBe(true);
  });

  it('400 is never retried on the same model; the fallback gets one try', async () => {
    const h = harness({ primary: [apiError(400)], fallback: [apiError(400)] });
    const err = await failureOf(h.model.generateJson(request()));
    expect(err.kind).toBe('bad_request');
    expect(err.retryable).toBe(false);
    expect(h.order()).toEqual(['primary', 'fallback']);
    expect(h.sleeps).toEqual([]);
  });

  it('401/403 (key problem) stops immediately: no retry, no fallback', async () => {
    const h = harness({ primary: [apiError(403)], fallback: [ok(good)] });
    const err = await failureOf(h.model.generateJson(request()));
    expect(err.kind).toBe('config');
    expect(err.retryable).toBe(false);
    expect(h.order()).toEqual(['primary']);
  });
});

describe('time limits', () => {
  it('caps each attempt at the per-attempt timeout', async () => {
    const h = harness({ primary: [ok(good)] });
    await h.model.generateJson(request());
    expect(h.calls[0]!.config!.httpOptions!.timeout).toBe(12_345);
  });

  it('does not start a new attempt after the overall deadline', async () => {
    let now = 0;
    const realNow = Date.now;
    Date.now = () => now;
    try {
      const calls: string[] = [];
      const model = new GeminiChatModel({
        models: [
          { id: 'primary', thinking: 'minimal' },
          { id: 'fallback', thinking: 'minimal' },
        ],
        deadlineMs: 20_000,
        random: () => 0.5,
        sleep: async (ms) => void (now += ms),
        generate: async (p) => {
          calls.push(p.model);
          now += 15_000; // each attempt runs into its timeout
          throw new TypeError('timeout');
        },
      });
      const err = await failureOf(model.generateJson(request()));
      expect(err.kind).toBe('unavailable');
      expect(calls).toEqual(['primary', 'fallback']); // 2 attempts fit in 20s, a third would not
    } finally {
      Date.now = realNow;
    }
  });
});

describe('output problems are never returned as answers', () => {
  it('empty output falls back; empty everywhere is an "empty" error, not a no-answer', async () => {
    const h = harness({ primary: [reply({ text: '' })], fallback: [reply({})] });
    const err = await failureOf(h.model.generateJson(request()));
    expect(err.kind).toBe('empty');
    expect(err.retryable).toBe(true);
    expect(h.order()).toEqual(['primary', 'fallback']);
  });

  it('MAX_TOKENS (thinking ate the budget) is rejected even with partial text, then fallback succeeds', async () => {
    const h = harness({
      primary: [
        reply({
          text: '{"answerable": true, "answer": "Rent is',
          finish: 'MAX_TOKENS',
          thoughts: 2000,
        }),
      ],
      fallback: [ok(good)],
    });
    const res = await h.model.generateJson(request());
    expect(res.data).toEqual(good);
    expect(res.meta.fallbackUsed).toBe(true);
  });

  it('MAX_TOKENS with complete-looking JSON is still rejected', async () => {
    const h = harness({
      primary: [reply({ text: JSON.stringify(good), finish: 'MAX_TOKENS' })],
      fallback: [reply({ text: JSON.stringify(good), finish: 'MAX_TOKENS' })],
    });
    const err = await failureOf(h.model.generateJson(request()));
    expect(err.kind).toBe('max_tokens');
  });

  it('invalid JSON falls back', async () => {
    const h = harness({
      primary: [reply({ text: '{"answerable": true, answer: oops' })],
      fallback: [ok(good)],
    });
    expect((await h.model.generateJson(request())).meta.model).toBe('fallback');
  });

  it('JSON that fails the schema falls back; failing everywhere is "invalid_schema"', async () => {
    const h = harness({
      primary: [ok({ answerable: 'yes', answer: 1 })],
      fallback: [ok({ answer: 'missing flag' })],
    });
    const err = await failureOf(h.model.generateJson(request()));
    expect(err.kind).toBe('invalid_schema');
  });

  it('unexpected finish reasons (OTHER, MALFORMED_RESPONSE) fall back', async () => {
    const h = harness({
      primary: [reply({ text: JSON.stringify(good), finish: 'OTHER' })],
      fallback: [ok(good)],
    });
    expect((await h.model.generateJson(request())).meta.model).toBe('fallback');
  });

  it("a reply failing the caller's validation (invented citation) falls back", async () => {
    const validate = (r: z.infer<typeof schema>) => {
      if (r.answer.includes('[9]')) throw new GenerationError('invalid_citations', 'cited [9]');
    };
    const h = harness({
      primary: [ok({ answerable: true, answer: 'Made up [9].' })],
      fallback: [ok(good)],
    });
    const res = await h.model.generateJson(request({ validate }));
    expect(res.data).toEqual(good);
    expect(res.meta.fallbackUsed).toBe(true);

    const h2 = harness({
      primary: [ok({ answerable: true, answer: 'Made up [9].' })],
      fallback: [ok({ answerable: true, answer: 'Also made up [9].' })],
    });
    expect((await failureOf(h2.model.generateJson(request({ validate })))).kind).toBe(
      'invalid_citations',
    );
  });

  it('a safety block is final: no fallback', async () => {
    const h = harness({ primary: [reply({ text: '', finish: 'SAFETY' })], fallback: [ok(good)] });
    const err = await failureOf(h.model.generateJson(request()));
    expect(err.kind).toBe('blocked');
    expect(err.retryable).toBe(false);
    expect(h.order()).toEqual(['primary']);
  });

  it('a blocked prompt is final', async () => {
    const h = harness({ primary: [reply({ blockReason: 'PROHIBITED_CONTENT' })] });
    expect((await failureOf(h.model.generateJson(request()))).kind).toBe('blocked');
  });
});

describe('suggestedRetryDelayMs', () => {
  it.each([
    ['{"retryDelay": "17s"}', 17_000],
    ['Please retry in 2.5s.', 2500],
    ['quota exceeded', null],
  ])('%s → %s', (message, expected) => {
    expect(suggestedRetryDelayMs(new Error(message))).toBe(expected);
  });
});

describe('circuit breaker: an exhausted quota fails fast', () => {
  const coolDown = (s: number) => apiError(429, `{"retryDelay": "${s}s"}`);

  it('after a long cool-down, later requests skip that model and go straight to the fallback', async () => {
    const h = harness({ primary: [coolDown(60)], fallback: [ok(good), ok(good)] });
    await h.model.generateJson(request());
    expect(h.order()).toEqual(['primary', 'fallback']);
    const res = await h.model.generateJson(request());
    expect(h.order()).toEqual(['primary', 'fallback', 'fallback']); // primary not called
    expect(res.meta).toMatchObject({ calls: 1, fallbackUsed: true });
  });

  it('with every model cooling down, no call is made and the error is a retryable rate limit', async () => {
    const h = harness({
      primary: [coolDown(60)],
      fallback: [coolDown(60), coolDown(60), coolDown(60)],
    });
    await failureOf(h.model.generateJson(request()));
    const calls = h.calls.length;
    const err = await failureOf(h.model.generateJson(request()));
    expect(h.calls).toHaveLength(calls);
    expect(err.kind).toBe('rate_limited');
    expect(err.retryable).toBe(true);
  });

  it('tries the model again once the cool-down is over', async () => {
    let now = 0;
    const h = harness(
      { primary: [coolDown(60), ok(good)], fallback: [ok(good)] },
      { breaker: { now: () => now } },
    );
    await h.model.generateJson(request());
    now = 61_000;
    const res = await h.model.generateJson(request());
    expect(res.meta.model).toBe('primary');
  });

  it('repeated 503s across requests open the breaker; a success resets the count', async () => {
    const h = harness(
      {
        primary: [apiError(503), ok(good), apiError(503), apiError(503), apiError(503)],
        fallback: Array.from({ length: 5 }, () => ok(good)),
      },
      { primaryRetries: 0, breaker: { threshold: 3 } },
    );
    await h.model.generateJson(request()); // 503 → fallback
    await h.model.generateJson(request()); // primary ok: count reset
    for (let i = 0; i < 3; i++) await h.model.generateJson(request()); // 3 × 503 → fallback
    const before = h.order().filter((m) => m === 'primary').length;
    await h.model.generateJson(request());
    expect(h.order().filter((m) => m === 'primary')).toHaveLength(before); // skipped now
  });

  it('content problems (an unverifiable answer) do not count against the model', async () => {
    const h = harness(
      { primary: [ok({ answerable: true, answer: 'x' }), ok(good)], fallback: [ok(good)] },
      { breaker: { threshold: 1 } },
    );
    const validate = (d: { answer: string }) => {
      if (d.answer === 'x') throw new GenerationError('invalid_citations', 'bad');
    };
    await h.model.generateJson(request({ validate }));
    const res = await h.model.generateJson(request({ validate }));
    expect(res.meta.model).toBe('primary');
  });
});
