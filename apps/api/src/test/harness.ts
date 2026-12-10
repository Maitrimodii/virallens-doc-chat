import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeEach } from 'vitest';
import { createApp, type AppDeps } from '../app.js';
import { createDb, type Database } from '../db/client.js';
import { testDatabaseUrl } from './db-url.js';

export interface TestContext {
  pool: pg.Pool;
  db: Database;
  app: ReturnType<typeof createApp>;
}

/**
 * Call at the top of a test file. Gives a real app wired to the test database,
 * with every table emptied before each test.
 */
export function useTestApp(config: Partial<AppDeps['config']> = {}): TestContext {
  const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 5 });
  const db = createDb(pool);
  const app = createApp({
    pool,
    db,
    config: { cookieSecure: false, authRateLimit: 1000, accountRateLimit: 1000, ...config },
  });

  beforeEach(async () => {
    // users cascades to everything user-owned.
    await pool.query('TRUNCATE users CASCADE');
  });
  afterAll(async () => {
    await pool.end();
  });

  return { pool, db, app };
}

/** Signs up a fresh user and returns a cookie-carrying agent plus the user record. */
export async function signUp(
  app: TestContext['app'],
  email: string,
  password = 'correct horse battery',
) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/signup').send({ email, password }).expect(201);
  return { agent, user: res.body.user as { id: string; email: string } };
}
