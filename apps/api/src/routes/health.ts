import { Router } from 'express';
import type pg from 'pg';
import type { Health } from '@virallens/shared';

export function healthRouter(pool: pg.Pool): Router {
  const router = Router();
  router.get('/health', async (_req, res) => {
    let db: Health['db'] = 'up';
    try {
      await pool.query('SELECT 1');
    } catch {
      db = 'down';
    }
    const body: Health = { status: 'ok', db };
    res.status(db === 'up' ? 200 : 503).json(body);
  });
  return router;
}
