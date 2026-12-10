import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type pg from 'pg';
import { createApp } from './app.js';

function fakePool(ok: boolean): pg.Pool {
  return {
    query: async () => (ok ? { rows: [] } : Promise.reject(new Error('down'))),
  } as unknown as pg.Pool;
}

describe('GET /health', () => {
  it('reports db up', async () => {
    const res = await request(createApp({ pool: fakePool(true) })).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('returns 503 when the db is unreachable', async () => {
    const res = await request(createApp({ pool: fakePool(false) })).get('/health');
    expect(res.status).toBe(503);
    expect(res.body.db).toBe('down');
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(createApp({ pool: fakePool(true) })).get('/nope');
    expect(res.status).toBe(404);
  });
});
