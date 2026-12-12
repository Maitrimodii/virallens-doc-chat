import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type pg from 'pg';
import type { Database } from './db/client.js';
import { logger, serializeErr } from './logger.js';
import { sameOriginWrites } from './auth/middleware.js';
import { errorHandler } from './http/errors.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { documentsRouter } from './routes/documents.js';
import { conversationsRouter } from './routes/conversations.js';
import type { ChatModel, Embedder } from './ai/types.js';
import type { QueryEmbeddingCache } from './ai/query-cache.js';
import type { Storage } from './storage/index.js';
import type { IngestQueue } from './ingest/queue.js';

export interface AppDeps {
  pool: pg.Pool;
  db: Database;
  storage: Storage;
  queue: IngestQueue;
  embedder: Embedder;
  llm: ChatModel;
  queryCache?: QueryEmbeddingCache;
  config: {
    cookieSecure: boolean;
    authRateLimit: number;
    accountRateLimit: number;
    maxUploadBytes: number;
    chatRateLimit: number;
    uploadRateLimit: number;
    minSimilarity: number;
    /** Floor for keyword-only matches; see retrieve.ts. Default 0. */
    keywordMinSimilarity?: number;
    topK: number;
    maxOutputTokens: number;
    /** Trusted proxy hops for X-Forwarded-For. Default 1 (the Next.js server). */
    trustProxyHops?: number;
    /** If set, every request except /health must carry it in X-Proxy-Secret. */
    proxySecret?: string;
  };
}

/** Builds the Express app without listening, so tests can drive it with supertest. */
export function createApp({
  pool,
  db,
  storage,
  queue,
  embedder,
  llm,
  queryCache,
  config,
}: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // The Next.js server, plus any load balancer in front of the API (API_TRUST_PROXY_HOPS).
  app.set('trust proxy', config.trustProxyHops ?? 1);
  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      serializers: { err: serializeErr },
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );
  if (config.proxySecret) app.use(requireProxySecret(config.proxySecret));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));
  app.use(sameOriginWrites);

  app.use(healthRouter(pool));
  app.use(authRouter(db, config));
  app.use(documentsRouter({ db, storage, queue }, config));
  app.use(conversationsRouter({ db, embedder, llm, queryCache, config }, config));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use(errorHandler);

  return app;
}

/**
 * Only the web server knows the secret, so a request without it didn't come through the
 * web app's proxy: refuse it before it reaches any route. /health stays open for the
 * host's health checks. Digests are compared so the check takes the same time either way.
 */
function requireProxySecret(secret: string): express.RequestHandler {
  const expected = createHash('sha256').update(secret).digest();
  return (req, res, next) => {
    if (req.path === '/health') return next();
    const given = createHash('sha256')
      .update(String(req.headers['x-proxy-secret'] ?? ''))
      .digest();
    if (!timingSafeEqual(given, expected)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  };
}
