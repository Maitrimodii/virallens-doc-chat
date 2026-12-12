import { z } from 'zod';
import { EMBED_DIM } from '../db/schema.js';

/**
 * All configuration comes from the environment and is validated once at boot.
 * A missing or malformed value fails fast with a readable message instead of
 * surfacing later as an obscure runtime error.
 */
const thinking = z.enum(['minimal', 'low', 'medium', 'high']);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  /**
   * Proxies in front of the API whose X-Forwarded-For entries are trusted. 1 = the Next.js
   * server (docker compose). 2 on Render: the web service, then Render's load balancer.
   */
  API_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /**
   * When set, the API only answers requests that carry it in X-Proxy-Secret, which only the
   * web server adds. Needed where the API has a public URL (Render's free tier), so nobody
   * can skip the web app's proxy or forge X-Forwarded-For. The web app must have the same value.
   */
  PROXY_SHARED_SECRET: z
    .string()
    .optional()
    .transform((v) => v || undefined)
    .pipe(z.string().min(32, 'must be at least 32 characters').optional()),
  /** Secure cookies need HTTPS. Defaults to true in production; local Docker over http sets false. */
  COOKIE_SECURE: z.stringbool().optional(),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(20),
  /** Failed sign-ins per account per IP per 15 minutes; 10x this per account overall. */
  AUTH_ACCOUNT_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  /** Questions per account per minute. Each can take several model calls on the free tier. */
  CHAT_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  /** Uploads (new documents and new versions) per account per hour. */
  UPLOAD_RATE_LIMIT: z.coerce.number().int().positive().default(60),

  GEMINI_API_KEY: z.string().default(''),
  /** Model ids were checked against the live models API; see docs/decisions.md before changing. */
  GEMINI_CHAT_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_CHAT_THINKING: thinking.default('minimal'),
  GEMINI_FALLBACK_CHAT_MODEL: z.string().default('gemini-3.6-flash'),
  GEMINI_FALLBACK_THINKING: thinking.default('minimal'),
  /** Per-attempt timeout; a slow attempt falls through to retry/fallback. */
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  /** Overall limit for one generation across retries and fallback. */
  GEMINI_DEADLINE_MS: z.coerce.number().int().positive().default(40_000),
  /** Visible answer budget; thinking tokens count against it too, hence minimal thinking. */
  ANSWER_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).default(2048),
  /** Best vector similarity below this (and no keyword hit) means "nothing relevant": abstain without calling the model. */
  RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.62),
  /**
   * Floor for chunks found only by keyword. Lower than RETRIEVAL_MIN_SIMILARITY, so exact codes
   * and numbers still qualify, but a chunk sharing one common word with an unrelated question doesn't.
   */
  RETRIEVAL_KEYWORD_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.5),
  RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(20).default(8),
  GEMINI_EMBED_MODEL: z.string().default('gemini-embedding-001'),
  /** Must equal the chunks.embedding column size: a different value would fail every insert and search. */
  EMBED_DIM: z.coerce
    .number()
    .int()
    .positive()
    .default(EMBED_DIM)
    .refine((v) => v === EMBED_DIM, {
      message: `must be ${EMBED_DIM}, the size of the chunks.embedding column. Changing it needs a schema migration and re-embedding every document.`,
    }),
  /** Gemini free tier limits embedding tokens per minute; the embedder throttles itself to this. */
  EMBED_TOKENS_PER_MINUTE: z.coerce.number().int().positive().default(25_000),
  /** Optional. Caches query embeddings so a repeated question isn't embedded again. */
  REDIS_URL: z
    .string()
    .optional()
    .transform((v) => v || undefined)
    .pipe(z.url({ protocol: /^rediss?$/ }).optional()),
  INGEST_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./data/uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(50),
  /** STORAGE_DRIVER=s3: any S3-compatible store. Empty values count as unset. */
  S3_ENDPOINT: z
    .string()
    .optional()
    .transform((v) => v || undefined)
    .pipe(z.url({ protocol: /^https?$/ }).optional()),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
});

export type Env = z.infer<typeof envSchema> & { COOKIE_SECURE: boolean };

/** Matches the `db` service in docker-compose.yml, so `npm run dev` works without a .env file. */
const LOCAL_DATABASE_URL = 'postgres://doc_chat:doc_chat@localhost:5432/doc_chat';

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const withDefaults =
    source.NODE_ENV === 'production' || source.DATABASE_URL
      ? source
      : { ...source, DATABASE_URL: LOCAL_DATABASE_URL };
  const parsed = envSchema.safeParse(withDefaults);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${issues.join('\n')}`);
  }
  const env = {
    ...parsed.data,
    COOKIE_SECURE: parsed.data.COOKIE_SECURE ?? parsed.data.NODE_ENV === 'production',
  };
  if (env.STORAGE_DRIVER === 's3') {
    // Fail at boot, not on the first upload.
    const missing = (['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const).filter(
      (k) => !env[k],
    );
    if (missing.length)
      throw new Error(
        `Invalid environment configuration:\n  - STORAGE_DRIVER=s3 needs ${missing.join(', ')}`,
      );
  }
  return env;
}
