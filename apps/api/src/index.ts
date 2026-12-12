import { loadEnv } from './config/env.js';
import { createPool } from './db/pool.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { deleteExpiredSessions } from './auth/sessions.js';
import { createApp } from './app.js';
import { createStorage } from './storage/index.js';
import { IngestWorker } from './ingest/worker.js';
import { createAi } from './ai/index.js';
import { logger } from './logger.js';
import { QueryEmbeddingCache } from './ai/query-cache.js';
import { createRedisStore } from './ai/redis-store.js';
import { checkEmbeddingModel } from './retrieval/embedding-model-check.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL);
const db = createDb(pool);

await runMigrations(db);
logger.info('database migrations applied');

const storage = createStorage(env);
const { embedder, chat } = createAi(env);
await checkEmbeddingModel(db, embedder.model);
const redis = env.REDIS_URL ? createRedisStore(env.REDIS_URL) : null;
const queryCache = redis
  ? new QueryEmbeddingCache(redis, {
      model: env.GEMINI_EMBED_MODEL,
      dimensions: embedder.dimensions,
    })
  : undefined;
if (!redis) logger.info('REDIS_URL is not set: query embeddings are not cached');
// Ingestion runs in the API process (fine for v1; it can move to its own process unchanged).
const worker = new IngestWorker(
  { db, storage, embedder, llm: chat },
  { concurrency: env.INGEST_CONCURRENCY },
);
worker.start();
const queue = worker;

const app = createApp({
  pool,
  db,
  storage,
  queue,
  embedder,
  llm: chat,
  queryCache,
  config: {
    maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
    cookieSecure: env.COOKIE_SECURE,
    authRateLimit: env.AUTH_RATE_LIMIT,
    accountRateLimit: env.AUTH_ACCOUNT_RATE_LIMIT,
    chatRateLimit: env.CHAT_RATE_LIMIT,
    uploadRateLimit: env.UPLOAD_RATE_LIMIT,
    minSimilarity: env.RETRIEVAL_MIN_SIMILARITY,
    keywordMinSimilarity: env.RETRIEVAL_KEYWORD_MIN_SIMILARITY,
    topK: env.RETRIEVAL_TOP_K,
    maxOutputTokens: env.ANSWER_MAX_OUTPUT_TOKENS,
    trustProxyHops: env.API_TRUST_PROXY_HOPS,
    proxySecret: env.PROXY_SHARED_SECRET,
  },
});

const server = app.listen(env.API_PORT, () => {
  logger.info(`API listening on :${env.API_PORT}`);
});

const cleanup = setInterval(
  () =>
    void deleteExpiredSessions(db).catch((err) => logger.warn({ err }, 'session cleanup failed')),
  60 * 60 * 1000,
);
cleanup.unref();

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  clearInterval(cleanup);
  server.close(() => {
    void worker
      .stop()
      .then(() => Promise.all([pool.end(), redis?.close()]))
      .finally(() => process.exit(0));
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
