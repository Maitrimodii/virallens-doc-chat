import { describe, expect, it } from 'vitest';
import { FakeEmbedder } from './fake.js';
import { QueryEmbeddingCache, type CacheStore } from './query-cache.js';
import { createRedisStore } from './redis-store.js';

class MapStore implements CacheStore {
  readonly data = new Map<string, string>();
  readonly ttls: number[] = [];
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async set(key: string, value: string, ttlSeconds: number) {
    this.data.set(key, value);
    this.ttls.push(ttlSeconds);
  }
}

const DIM = 64;
const opts = { model: 'embed-model', dimensions: DIM };
const close = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]!) < 1e-6);

describe('QueryEmbeddingCache', () => {
  it('embeds a repeated question once, and returns the same vector', async () => {
    const embedder = new FakeEmbedder(DIM);
    const cache = new QueryEmbeddingCache(new MapStore(), opts);

    const first = await cache.embedQuery(embedder, 'user-1', 'What is the parking fee?');
    await new Promise((r) => setImmediate(r)); // the write happens after the answer returns
    const again = await cache.embedQuery(embedder, 'user-1', 'What is the parking fee?');

    expect(embedder.calls).toBe(1);
    expect(again).toHaveLength(DIM);
    expect(close(again, first)).toBe(true);
  });

  it("keeps each user's entries apart, and never puts the question in the key", async () => {
    const store = new MapStore();
    const embedder = new FakeEmbedder(DIM);
    const cache = new QueryEmbeddingCache(store, { ...opts, ttlSeconds: 60 });

    await cache.embedQuery(embedder, 'user-1', 'secret merger plans');
    await new Promise((r) => setImmediate(r));
    await cache.embedQuery(embedder, 'user-2', 'secret merger plans');
    await new Promise((r) => setImmediate(r));

    expect(embedder.calls).toBe(2);
    const keys = [...store.data.keys()];
    expect(keys).toHaveLength(2);
    expect(keys.join(' ')).not.toMatch(/secret|merger/);
    expect(keys.every((k) => k.startsWith('qemb:v1:embed-model:64:'))).toBe(true);
    expect(store.ttls).toEqual([60, 60]);
  });

  it('does not reuse entries made for another model or size', async () => {
    const store = new MapStore();
    const embedder = new FakeEmbedder(DIM);
    await new QueryEmbeddingCache(store, opts).embedQuery(embedder, 'u', 'q');
    await new Promise((r) => setImmediate(r));
    await new QueryEmbeddingCache(store, { ...opts, model: 'other' }).embedQuery(
      embedder,
      'u',
      'q',
    );
    expect(embedder.calls).toBe(2);
  });

  it('re-embeds when an entry is damaged', async () => {
    const store = new MapStore();
    const embedder = new FakeEmbedder(DIM);
    const cache = new QueryEmbeddingCache(store, opts);
    await cache.embedQuery(embedder, 'u', 'q');
    await new Promise((r) => setImmediate(r));
    for (const key of store.data.keys()) store.data.set(key, 'not a vector');

    const v = await cache.embedQuery(embedder, 'u', 'q');
    expect(embedder.calls).toBe(2);
    expect(v).toHaveLength(DIM);
  });

  it('embeds as normal when the store fails or is too slow', async () => {
    const embedder = new FakeEmbedder(DIM);
    const broken: CacheStore = {
      get: () => Promise.reject(new Error('connection refused')),
      set: () => Promise.reject(new Error('connection refused')),
    };
    const hanging: CacheStore = {
      get: () => new Promise(() => {}),
      set: () => new Promise(() => {}),
    };

    expect(await new QueryEmbeddingCache(broken, opts).embedQuery(embedder, 'u', 'q')).toHaveLength(
      DIM,
    );
    const started = performance.now();
    const slow = new QueryEmbeddingCache(hanging, { ...opts, timeoutMs: 50 });
    expect(await slow.embedQuery(embedder, 'u', 'q')).toHaveLength(DIM);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('passes embedding errors through, and caches nothing for them', async () => {
    const store = new MapStore();
    const failing = new FakeEmbedder(DIM);
    failing.embedQuery = () => Promise.reject(new Error('quota exceeded'));
    const cache = new QueryEmbeddingCache(store, opts);
    await expect(cache.embedQuery(failing, 'u', 'q')).rejects.toThrow('quota exceeded');
    expect(store.data.size).toBe(0);
  });
});

describe('createRedisStore', () => {
  it('fails fast instead of waiting while Redis is unreachable', async () => {
    const store = createRedisStore('redis://127.0.0.1:1');
    try {
      const started = performance.now();
      await expect(store.get('k')).rejects.toThrow();
      await expect(store.set('k', 'v', 10)).rejects.toThrow();
      expect(performance.now() - started).toBeLessThan(500);
    } finally {
      await store.close();
    }
  });

  // Runs against a real Redis when one is configured (npm run db:up starts one on localhost).
  it.skipIf(!process.env.REDIS_URL)('stores values with an expiry', async () => {
    const store = createRedisStore(process.env.REDIS_URL!);
    try {
      const key = `qemb:test:${Date.now()}`;
      // The client connects in the background; give it a moment.
      for (let i = 0; i < 20 && (await store.get(key).catch(() => 'down')) === 'down'; i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      await store.set(key, 'value', 5);
      expect(await store.get(key)).toBe('value');
    } finally {
      await store.close();
    }
  });
});
