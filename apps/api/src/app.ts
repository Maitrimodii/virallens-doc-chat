import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type pg from 'pg';
import { logger } from './logger.js';
import { healthRouter } from './routes/health.js';

export interface AppDeps {
  pool: pg.Pool;
}

/** Builds the Express app without listening, so tests can drive it with supertest. */
export function createApp({ pool }: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // Behind the Next.js proxy / a hosting load balancer.
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter(pool));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    req.log.error({ err }, 'unhandled error');
    res.status(500).json({ error: 'Something went wrong' });
  };
  app.use(onError);

  return app;
}
