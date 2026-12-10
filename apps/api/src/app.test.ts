import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type pg from 'pg';
import type { Database } from './db/client.js';
import type { Storage } from './storage/index.js';
import { createApp } from './app.js';
import { FakeChatModel, FakeEmbedder } from './ai/fake.js';

function appWithPool(ok: boolean) {
  const pool = {
    query: async () => (ok ? { rows: [] } : Promise.reject(new Error('down'))),
  } as unknown as pg.Pool;
  return createApp({
    pool,
    db: {} as Database,
    storage: {} as Storage,
    queue: { enqueue: async () => undefined },
    embedder: new FakeEmbedder(),
    llm: new FakeChatModel(),
    config: {
      cookieSecure: false,
      authRateLimit: 10,
      accountRateLimit: 10,
      maxUploadBytes: 1024,
      chatRateLimit: 10,
      uploadRateLimit: 10,
      minSimilarity: 0.2,
      topK: 8,
      maxOutputTokens: 2048,
    },
  });
}

describe('GET /health', () => {
  it('reports db up', async () => {
    const res = await request(appWithPool(true)).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('returns 503 when the db is unreachable', async () => {
    const res = await request(appWithPool(false)).get('/health');
    expect(res.status).toBe(503);
    expect(res.body.db).toBe('down');
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(appWithPool(true)).get('/nope');
    expect(res.status).toBe(404);
  });

  it('rejects malformed JSON with 400, not 500', async () => {
    const res = await request(appWithPool(true))
      .post('/auth/login')
      .set('content-type', 'application/json')
      .send('{not json');
    expect(res.status).toBe(400);
  });
});
