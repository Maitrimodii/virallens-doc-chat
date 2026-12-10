import { loadEnv } from './config/env.js';
import { createPool } from './db/pool.js';
import { createApp } from './app.js';
import { logger } from './logger.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL);
const app = createApp({ pool });

const server = app.listen(env.API_PORT, () => {
  logger.info(`API listening on :${env.API_PORT}`);
});

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
