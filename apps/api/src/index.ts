import { loadEnv } from './config/env.js';
import { createPool } from './db/pool.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { deleteExpiredSessions } from './auth/sessions.js';
import { createApp } from './app.js';
import { logger } from './logger.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL);
const db = createDb(pool);

await runMigrations(db);
logger.info('database migrations applied');

const app = createApp({
  pool,
  db,
  config: {
    cookieSecure: env.COOKIE_SECURE,
    authRateLimit: env.AUTH_RATE_LIMIT,
    accountRateLimit: env.AUTH_ACCOUNT_RATE_LIMIT,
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
    void pool.end().finally(() => process.exit(0));
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
