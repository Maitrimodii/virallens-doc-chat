import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeEach } from 'vitest';
import { createApp, type AppDeps } from '../app.js';
import { createDb, type Database } from '../db/client.js';
import { LocalDiskStorage } from '../storage/local.js';
import { FakeChatModel, FakeEmbedder } from '../ai/fake.js';
import { testDatabaseUrl } from './db-url.js';

export interface TestContext {
  pool: pg.Pool;
  db: Database;
  app: ReturnType<typeof createApp>;
  /** Root of this test file's private file storage. */
  storageDir: string;
  /** Version ids handed to the ingestion queue, in order. Cleared before each test. */
  enqueued: string[];
  embedder: FakeEmbedder;
  /** Script replies with `llm.respondWith(...)`; inspect `llm.requests`. Reset before each test. */
  llm: FakeChatModel;
}

export const TEST_MAX_UPLOAD_BYTES = 64 * 1024;

/**
 * Call at the top of a test file (or describe block). Gives a real app wired to the
 * test database and a temp storage dir, with all tables emptied before each test.
 */
export function useTestApp(config: Partial<AppDeps['config']> = {}): TestContext {
  const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 5 });
  const db = createDb(pool);
  const storageDir = mkdtempSync(path.join(os.tmpdir(), 'doc-chat-test-storage-'));
  const enqueued: string[] = [];
  const embedder = new FakeEmbedder();
  // A stable object the app holds; its script is swapped out before each test.
  const llm = new FakeChatModel();
  const app = createApp({
    pool,
    db,
    storage: new LocalDiskStorage(storageDir),
    queue: { enqueue: async (id) => void enqueued.push(id) },
    embedder,
    llm,
    config: {
      cookieSecure: false,
      authRateLimit: 1000,
      accountRateLimit: 1000,
      maxUploadBytes: TEST_MAX_UPLOAD_BYTES,
      chatRateLimit: 1000,
      uploadRateLimit: 1000,
      minSimilarity: 0.2,
      topK: 8,
      maxOutputTokens: 2048,
      ...config,
    },
  });

  beforeEach(async () => {
    // users cascades to everything user-owned; pending file removals aren't user-owned.
    await pool.query('TRUNCATE users, pending_file_deletions CASCADE');
    rmSync(storageDir, { recursive: true, force: true });
    mkdirSync(storageDir, { recursive: true });
    enqueued.length = 0;
    llm.reset();
  });
  afterAll(async () => {
    await pool.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  return { pool, db, app, storageDir, enqueued, embedder, llm };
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
