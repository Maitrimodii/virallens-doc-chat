import { createHash } from 'node:crypto';
import { logger } from '../logger.js';
import type { Embedder } from './types.js';

/** Where cached vectors live: Redis in production, a Map in tests. Values are opaque strings. */
export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export interface QueryCacheOptions {
  /** Changes whenever a cached vector would no longer match a fresh one: the model and size. */
  model: string;
  dimensions: number;
  ttlSeconds?: number;
  /** A cache slower than this is skipped: it should save time, never cost it. */
  timeoutMs?: number;
}

const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_TIMEOUT_MS = 250;
/** Cache failures are logged at most this often, so an outage doesn't flood the logs. */
const WARN_EVERY_MS = 60_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`cache did not answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Caches query embeddings, so asking the same question again doesn't embed it again.
 *
 * Entries are per user: a shared entry would let one user learn, from how fast an answer
 * came back, that someone else had asked the same question. The key holds a hash of the
 * question, never its text. Vectors are stored as float32, the precision pgvector compares at.
 *
 * The cache is only ever an optimisation: if the store fails or is slow, the question is
 * embedded as if there were no cache.
 */
export class QueryEmbeddingCache {
  private readonly prefix: string;
  private readonly ttlSeconds: number;
  private readonly timeoutMs: number;
  private lastWarning = 0;

  constructor(
    private readonly store: CacheStore,
    private readonly opts: QueryCacheOptions,
  ) {
    this.prefix = `qemb:v1:${opts.model}:${opts.dimensions}`;
    this.ttlSeconds = opts.ttlSeconds ?? DEFAULT_TTL_SECONDS;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async embedQuery(embedder: Embedder, userId: string, text: string): Promise<number[]> {
    const key = `${this.prefix}:${userId}:${createHash('sha256').update(text).digest('hex')}`;

    const cached = await this.read(key);
    if (cached) return cached;

    // Embedding errors propagate unchanged: callers tell config problems from outages.
    const vector = await embedder.embedQuery(text);
    void this.write(key, vector);
    return vector;
  }

  private async read(key: string): Promise<number[] | null> {
    let value: string | null;
    try {
      value = await withTimeout(this.store.get(key), this.timeoutMs);
    } catch (err) {
      this.warn(err, 'read');
      return null;
    }
    if (value === null) return null;
    const bytes = Buffer.from(value, 'base64');
    if (bytes.length !== this.opts.dimensions * 4) return null; // not ours, or damaged: re-embed
    // Copy first: a Buffer can start at any offset in its pool, and a Float32Array needs 4-byte alignment.
    return Array.from(new Float32Array(new Uint8Array(bytes).buffer));
  }

  private async write(key: string, vector: number[]): Promise<void> {
    if (vector.length !== this.opts.dimensions) return;
    const value = Buffer.from(new Float32Array(vector).buffer).toString('base64');
    try {
      await withTimeout(this.store.set(key, value, this.ttlSeconds), this.timeoutMs);
    } catch (err) {
      this.warn(err, 'write');
    }
  }

  private warn(err: unknown, op: 'read' | 'write') {
    const now = Date.now();
    if (now - this.lastWarning < WARN_EVERY_MS) return;
    this.lastWarning = now;
    logger.warn({ err, op }, 'query embedding cache unavailable; embedding without it');
  }
}
