import { createClient } from '@redis/client';
import { logger } from '../logger.js';
import type { CacheStore } from './query-cache.js';

export interface RedisStore extends CacheStore {
  close(): Promise<void>;
}

const WARN_EVERY_MS = 60_000;

/**
 * A CacheStore on Redis. It never holds the API up: it connects in the background,
 * keeps reconnecting if Redis goes away, and while it's disconnected every command
 * fails at once (no offline queue), so callers just skip the cache.
 */
export function createRedisStore(url: string): RedisStore {
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 2_000,
      reconnectStrategy: (retries) => Math.min(250 * 2 ** retries, 10_000),
    },
  });

  // Without a listener, a connection error would crash the process. Log it, but not on every retry.
  let lastWarning = 0;
  client.on('error', (err: unknown) => {
    const now = Date.now();
    if (now - lastWarning < WARN_EVERY_MS) return;
    lastWarning = now;
    logger.warn({ err }, 'redis connection problem');
  });
  client.on('ready', () => logger.info('redis connected'));
  client.connect().catch(() => {
    // Reported through 'error' above; reconnecting continues in the background.
  });

  return {
    get: (key) => client.get(key),
    set: async (key, value, ttlSeconds) => {
      await client.set(key, value, { expiration: { type: 'EX', value: ttlSeconds } });
    },
    close: async () => {
      if (client.isOpen) await client.close();
    },
  };
}
