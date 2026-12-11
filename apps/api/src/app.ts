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
    topK: number;
    maxOutputTokens: number;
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
  // One proxy hop: the Next.js server (or the hosting load balancer).
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      serializers: { err: serializeErr },
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );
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
