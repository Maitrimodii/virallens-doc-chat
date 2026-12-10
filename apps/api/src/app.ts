import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type pg from 'pg';
import type { Database } from './db/client.js';
import { logger } from './logger.js';
import { sameOriginWrites } from './auth/middleware.js';
import { errorHandler } from './http/errors.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';

export interface AppDeps {
  pool: pg.Pool;
  db: Database;
  config: {
    cookieSecure: boolean;
    authRateLimit: number;
    accountRateLimit: number;
  };
}

/** Builds the Express app without listening, so tests can drive it with supertest. */
export function createApp({ pool, db, config }: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // One proxy hop: the Next.js server (or the hosting load balancer).
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));
  app.use(sameOriginWrites);

  app.use(healthRouter(pool));
  app.use(authRouter(db, config));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use(errorHandler);

  return app;
}
