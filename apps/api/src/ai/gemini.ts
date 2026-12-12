import {
  ApiError,
  GoogleGenAI,
  type EmbedContentParameters,
  type EmbedContentResponse,
} from '@google/genai';
import { estimateTokens } from '../ingest/chunker.js';
import { logger } from '../logger.js';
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
      if (attempt >= maxRetries) {
        throw new TransientAiError(
          `Gemini ${what} failed after ${attempt + 1} attempts (HTTP ${status ?? 'network'})`,
        );
      }
      const backoff = Math.min(60_000, 2 ** attempt * 2000) + Math.random() * 1000;
      const delay = Math.min(policy.maxDelayMs, suggestedDelayMs(err) ?? backoff);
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

  constructor(private readonly opts: GeminiEmbedderOptions) {
    this.model = opts.embedModel;
    this.dimensions = opts.dimensions;
    this.ai = new GoogleGenAI({ apiKey: opts.apiKey });
    this.budget = new TokenBudget(opts.embedTokensPerMinute);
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
    };
    // A question still counts against the budget, but doesn't queue behind ingestion.
    await this.budget.take(
      texts.reduce((n, t) => n + estimateTokens(t), 0),
      { wait: !query },
    );
    const send =
      this.opts.embed ?? ((params: EmbedContentParameters) => this.ai.models.embedContent(params));
    const res = await withRetry('embedding', policy, () =>
      send({
        model: this.opts.embedModel,
        contents: texts,
        config: { taskType, outputDimensionality: this.dimensions, httpOptions: { timeout } },
      }),
    );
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
    const [v] = await this.embed([text], 'RETRIEVAL_QUERY');
    return v!;
  }
}
