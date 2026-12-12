import {
  ApiError,
  GoogleGenAI,
  type EmbedContentParameters,
  type EmbedContentResponse,
} from '@google/genai';
import { estimateTokens } from '../ingest/chunker.js';
import { logger } from '../logger.js';
import { CircuitBreaker, type BreakerOptions } from './circuit-breaker.js';
import { TokenBudget } from './rate-limit.js';
import { AiConfigError, TransientAiError, l2Normalise, type Embedder } from './types.js';

export interface GeminiEmbedderOptions {
  apiKey: string;
  embedModel: string;
  dimensions: number;
  embedTokensPerMinute: number;
  /** Max texts per embedding request. */
  batchSize?: number;
  /** Retries for document batches (ingestion can afford to wait out rate limits). */
  maxRetries?: number;
  /** Per-request timeouts. The SDK has none by default: a stalled call waits up to 10 minutes. */
  documentTimeoutMs?: number;
  queryTimeoutMs?: number;
  /** Breaker for questions: while open, a question skips embedding and searches by keyword. */
  queryBreaker?: BreakerOptions;
  /** Test seams. */
  embed?: (params: EmbedContentParameters) => Promise<EmbedContentResponse>;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface RetryPolicy {
  maxRetries: number;
  /** Longest single wait, whatever Gemini suggests. */
  maxDelayMs: number;
  sleep: (ms: number) => Promise<void>;
  /** Told about every retryable failure: its HTTP status and any wait Gemini asked for. */
  onTransient?: (status: number | undefined, suggestedMs: number | null) => void;
  /** Stop retrying now (e.g. the breaker just opened): fail as after the last attempt. */
  giveUp?: () => boolean;
}

/** Ingestion waits out rate limits; a question someone is waiting on gives up quickly. */
const DOCUMENT_MAX_DELAY_MS = 65_000;
const QUERY_RETRIES = 2;
const QUERY_MAX_DELAY_MS = 5_000;

/** Gemini's 429 errors say how long to wait ("retryDelay": "17s"). */
function suggestedDelayMs(err: unknown): number | null {
  const m = String((err as Error)?.message ?? '').match(/retry(?:Delay"?:\s*"|\s+in\s+)([\d.]+)s/i);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

/** Retries rate limits and server errors with backoff; maps the rest to typed errors. */
async function withRetry<T>(what: string, policy: RetryPolicy, fn: () => Promise<T>): Promise<T> {
  const { maxRetries } = policy;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const status = err instanceof ApiError ? err.status : undefined;
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable) {
        // 400/401/403/404: a bad key, model name or request. Retrying won't help.
        logger.error({ status, what }, 'Gemini rejected the request');
        throw new AiConfigError(`Gemini rejected the ${what} request (HTTP ${status})`);
      }
      const suggested = suggestedDelayMs(err);
      policy.onTransient?.(status, suggested);
      if (attempt >= maxRetries || policy.giveUp?.()) {
        throw new TransientAiError(
          `Gemini ${what} failed after ${attempt + 1} attempts (HTTP ${status ?? 'network'})`,
        );
      }
      const backoff = Math.min(60_000, 2 ** attempt * 2000) + Math.random() * 1000;
      const delay = Math.min(policy.maxDelayMs, suggested ?? backoff);
      logger.warn({ status, what, attempt, delay }, 'Gemini call failed, retrying');
      await policy.sleep(delay);
    }
  }
}

export class GeminiEmbedder implements Embedder {
  readonly model: string;
  readonly dimensions: number;
  private readonly ai: GoogleGenAI;
  private readonly budget: TokenBudget;
  /**
   * Shared embedding quota: when Gemini rate-limits (from either path) with a long cool-down,
   * or questions keep failing, questions skip embedding for a while and use keyword search,
   * instead of each spending seconds on retries first.
   */
  private readonly queryBreaker: CircuitBreaker;

  constructor(private readonly opts: GeminiEmbedderOptions) {
    this.model = opts.embedModel;
    this.dimensions = opts.dimensions;
    this.ai = new GoogleGenAI({ apiKey: opts.apiKey });
    this.budget = new TokenBudget(opts.embedTokensPerMinute);
    this.queryBreaker = new CircuitBreaker(opts.queryBreaker);
  }

  private async embed(
    texts: string[],
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  ): Promise<number[][]> {
    const query = taskType === 'RETRIEVAL_QUERY';
    const timeout = query
      ? (this.opts.queryTimeoutMs ?? 10_000)
      : (this.opts.documentTimeoutMs ?? 60_000);
    const policy: RetryPolicy = {
      maxRetries: query ? QUERY_RETRIES : (this.opts.maxRetries ?? 5),
      maxDelayMs: query ? QUERY_MAX_DELAY_MS : DOCUMENT_MAX_DELAY_MS,
      sleep: this.opts.sleep ?? defaultSleep,
      onTransient: (status, suggested) => {
        if (status === 429 && suggested !== null && suggested > QUERY_MAX_DELAY_MS)
          this.queryBreaker.failed(suggested);
      },
      // Documents wait out rate limits; a question stops as soon as the breaker opens.
      giveUp: query ? () => this.queryBreaker.isOpen() : undefined,
    };
    // A question still counts against the budget, but doesn't queue behind ingestion.
    await this.budget.take(
      texts.reduce((n, t) => n + estimateTokens(t), 0),
      { wait: !query },
    );
    const send =
      this.opts.embed ?? ((params: EmbedContentParameters) => this.ai.models.embedContent(params));
    let res: EmbedContentResponse;
    try {
      res = await withRetry('embedding', policy, () =>
        send({
          model: this.opts.embedModel,
          contents: texts,
          config: { taskType, outputDimensionality: this.dimensions, httpOptions: { timeout } },
        }),
      );
    } catch (err) {
      if (query && err instanceof TransientAiError) this.queryBreaker.failed();
      throw err;
    }
    this.queryBreaker.succeeded();
    const vectors = (res.embeddings ?? []).map((e) => e.values ?? []);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== this.dimensions)) {
      throw new TransientAiError('Gemini returned an unexpected embedding response');
    }
    // Truncated (non-3072) Gemini embeddings are not normalised; cosine search expects unit vectors.
    return vectors.map(l2Normalise);
  }

  async embedDocuments(texts: string[], onBatch?: () => Promise<void>): Promise<number[][]> {
    const size = this.opts.batchSize ?? 50;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += size) {
      out.push(...(await this.embed(texts.slice(i, i + size), 'RETRIEVAL_DOCUMENT')));
      await onBatch?.();
    }
    return out;
  }

  async embedQuery(text: string): Promise<number[]> {
    if (this.queryBreaker.isOpen()) {
      throw new TransientAiError(
        `Gemini embedding is cooling down for ${this.queryBreaker.remainingMs()} ms; not called`,
      );
    }
    const [v] = await this.embed([text], 'RETRIEVAL_QUERY');
    return v!;
  }
}
