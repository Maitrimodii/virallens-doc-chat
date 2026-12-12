import { createHash } from 'node:crypto';
import {
  GenerationError,
  l2Normalise,
  type ChatModel,
  type Embedder,
  type JsonRequest,
  type JsonResult,
} from './types.js';

const STOPWORDS = new Set(
  'the a an of to and or in on for is are was be by with at as it this that from'.split(' '),
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}$%.]+/gu) ?? [])
    .map((t) => t.replace(/\.+$/, ''))
    .filter((t) => t && !STOPWORDS.has(t));
}

/**
 * Deterministic bag-of-words "embedding" (feature hashing). Texts that share words get
 * similar vectors, so retrieval tests behave like real search without network calls.
 */
export class FakeEmbedder implements Embedder {
  calls = 0;

  constructor(
    readonly dimensions = 768,
    readonly model: string = 'fake-bag-of-words',
  ) {}

  vector(text: string): number[] {
    const v = new Array<number>(this.dimensions).fill(0);
    for (const token of tokenize(text)) {
      const h = createHash('md5').update(token).digest();
      const idx = h.readUInt32LE(0) % this.dimensions;
      v[idx]! += h[4]! & 1 ? 1 : -1;
    }
    if (!v.some((x) => x !== 0)) v[0] = 1;
    return l2Normalise(v);
  }

  async embedDocuments(texts: string[], onBatch?: () => Promise<void>): Promise<number[][]> {
    this.calls++;
    await onBatch?.();
    return texts.map((t) => this.vector(t));
  }

  async embedQuery(text: string): Promise<number[]> {
    this.calls++;
    return this.vector(text);
  }
}

/**
 * Scripted chat model for tests. Each queued item is either a reply object (validated
 * with the request's schema and `validate`, exactly like the real client) or an Error
 * to throw. With nothing queued it returns a minimal summary-shaped reply.
 */
export class FakeChatModel implements ChatModel {
  readonly requests: JsonRequest<unknown>[] = [];
  private readonly queue: (unknown | Error)[] = [];

  reset(): void {
    this.requests.length = 0;
    this.queue.length = 0;
  }

  respondWith(...responses: (unknown | Error)[]): this {
    this.queue.push(...responses);
    return this;
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<JsonResult<T>> {
    this.requests.push(req as JsonRequest<unknown>);
    const next = this.queue.length
      ? this.queue.shift()
      : { summary: 'A test document.', suggestedQuestions: [] };
    if (next instanceof Error) throw next;
    const parsed = req.schema.safeParse(next);
    if (!parsed.success)
      throw new GenerationError('invalid_schema', 'fake reply did not match schema');
    req.validate?.(parsed.data);
    return {
      data: parsed.data,
      meta: {
        model: 'fake',
        finishReason: 'STOP',
        calls: 1,
        fallbackUsed: false,
        usage: { prompt: 0, output: 0, thoughts: 0, total: 0 },
      },
    };
  }
}
