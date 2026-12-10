import { ApiError, GoogleGenAI } from '@google/genai';
import { estimateTokens } from '../ingest/chunker.js';
import { logger } from '../logger.js';
import { TokenBudget } from './rate-limit.js';
import {
  AiConfigError,
  TransientAiError,
  l2Normalise,
  type ChatModel,
  type Embedder,
  type JsonRequest,
} from './types.js';

export interface GeminiOptions {
  apiKey: string;
  chatModel: string;
  /** Used when the primary model is overloaded, rate-limited or unavailable (common on the free tier). */
  fallbackChatModel?: string;
  embedModel: string;
  dimensions: number;
  embedTokensPerMinute: number;
  /** Max texts per embedding request. */
  batchSize?: number;
  maxRetries?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Gemini's 429 errors say how long to wait ("retryDelay": "17s"). */
function suggestedDelayMs(err: unknown): number | null {
  const m = String((err as Error)?.message ?? '').match(/retry(?:Delay"?:\s*"|\s+in\s+)([\d.]+)s/i);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

/** Retries rate limits and server errors with backoff; maps the rest to typed errors. */
async function withRetry<T>(what: string, maxRetries: number, fn: () => Promise<T>): Promise<T> {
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
      const delay = Math.min(65_000, suggestedDelayMs(err) ?? backoff);
      logger.warn({ status, what, attempt, delay }, 'Gemini call failed, retrying');
      await sleep(delay);
    }
  }
}

export class GeminiEmbedder implements Embedder {
  readonly dimensions: number;
  private readonly ai: GoogleGenAI;
  private readonly budget: TokenBudget;

  constructor(private readonly opts: GeminiOptions) {
    this.dimensions = opts.dimensions;
    this.ai = new GoogleGenAI({ apiKey: opts.apiKey });
    this.budget = new TokenBudget(opts.embedTokensPerMinute);
  }

  private async embed(
    texts: string[],
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  ): Promise<number[][]> {
    await this.budget.take(texts.reduce((n, t) => n + estimateTokens(t), 0));
    const res = await withRetry('embedding', this.opts.maxRetries ?? 5, () =>
      this.ai.models.embedContent({
        model: this.opts.embedModel,
        contents: texts,
        config: { taskType, outputDimensionality: this.dimensions },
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

export class GeminiChatModel implements ChatModel {
  private readonly ai: GoogleGenAI;

  constructor(private readonly opts: GeminiOptions) {
    this.ai = new GoogleGenAI({ apiKey: opts.apiKey });
  }

  async generateJson(req: JsonRequest): Promise<unknown> {
    const models = [this.opts.chatModel, this.opts.fallbackChatModel].filter(
      (m, i, all): m is string => Boolean(m) && all.indexOf(m) === i,
    );
    let lastError: unknown;
    for (const [i, model] of models.entries()) {
      const isLast = i === models.length - 1;
      try {
        // Try the primary briefly; the fallback gets the full retry budget.
        return await this.generateJsonWith(model, req, isLast ? (this.opts.maxRetries ?? 3) : 1);
      } catch (err) {
        lastError = err;
        if (!isLast)
          logger.warn(
            { model, err: (err as Error).message },
            'falling back to the next Gemini model',
          );
      }
    }
    throw lastError;
  }

  private async generateJsonWith(
    model: string,
    req: JsonRequest,
    maxRetries: number,
  ): Promise<unknown> {
    const res = await withRetry('generation', maxRetries, () =>
      this.ai.models.generateContent({
        model,
        contents: req.prompt,
        config: {
          systemInstruction: req.system,
          responseMimeType: 'application/json',
          responseJsonSchema: req.schema,
          // Thinking models spend output tokens on reasoning before answering, so leave headroom.
          maxOutputTokens: (req.maxOutputTokens ?? 1024) + 2048,
          temperature: 0.2,
        },
      }),
    );
    const text = res.text;
    if (!text) {
      const finish = res.candidates?.[0]?.finishReason;
      throw new TransientAiError(`Gemini returned no text (finishReason=${finish ?? 'unknown'})`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new TransientAiError('Gemini returned malformed JSON');
    }
  }
}
