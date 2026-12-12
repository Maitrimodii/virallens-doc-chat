import type { z } from 'zod';

/** Provider-neutral AI interfaces. Gemini implements them in production, fakes in tests. */

export interface Embedder {
  /** Identifies the vector space: vectors from different models are never compared. */
  readonly model: string;
  readonly dimensions: number;
  /** Embeds passages for storage. Returned vectors are L2-normalised. */
  embedDocuments(texts: string[], onBatch?: () => Promise<void>): Promise<number[][]>;
  /** Embeds a search query. Returned vector is L2-normalised. */
  embedQuery(text: string): Promise<number[]>;
}

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface JsonRequest<T> {
  /** Short label for logs and metrics, e.g. "answer" or "summary". Never content. */
  purpose: string;
  system: string;
  prompt: string;
  /** Sent to the model as JSON Schema AND used to validate the reply. */
  schema: z.ZodType<T>;
  /** Visible-output budget. Thinking tokens also count against the model's limit. */
  maxOutputTokens: number;
  /**
   * Extra checks on the parsed reply (e.g. citation ids). Throw a GenerationError to
   * reject it; the client then tries the fallback model instead of returning it.
   */
  validate?: (data: T) => void;
}

export interface TokenUsage {
  prompt: number;
  output: number;
  thoughts: number;
  total: number;
}

export interface GenerationMeta {
  model: string;
  finishReason: string;
  /** Total model calls made, across retries and fallback. */
  calls: number;
  fallbackUsed: boolean;
  usage: TokenUsage;
}

export interface JsonResult<T> {
  data: T;
  meta: GenerationMeta;
}

export interface ChatModel {
  generateJson<T>(req: JsonRequest<T>): Promise<JsonResult<T>>;
}

/**
 * Why a generation attempt failed. None of these mean "the documents don't contain
 * the answer": that is only ever a successful, validated reply saying so.
 */
export type GenerationErrorKind =
  | 'rate_limited' // 429
  | 'unavailable' // 5xx, network error or timeout
  | 'model_not_found' // 404: retired or unknown model id
  | 'bad_request' // 400: our request is wrong for this model
  | 'config' // 401/403: key missing, invalid or blocked
  | 'blocked' // safety / recitation / prohibited-content stop
  | 'max_tokens' // output budget exhausted (often by thinking)
  | 'empty' // no text returned
  | 'bad_output' // unexpected finish reason (OTHER, MALFORMED_RESPONSE, ...)
  | 'invalid_json'
  | 'invalid_schema'
  | 'invalid_citations';

const RETRYABLE: ReadonlySet<GenerationErrorKind> = new Set([
  'rate_limited',
  'unavailable',
  'max_tokens',
  'empty',
  'bad_output',
  'invalid_json',
  'invalid_schema',
  'invalid_citations',
]);

export class GenerationError extends Error {
  /** True when trying again later might work; false for config problems and blocked content. */
  readonly retryable: boolean;

  constructor(
    readonly kind: GenerationErrorKind,
    message: string,
    readonly details: { model?: string; status?: number } = {},
  ) {
    super(message);
    this.retryable = RETRYABLE.has(kind);
  }
}

/** An embedding call failed in a way worth retrying later (rate limit, outage, network). */
export class TransientAiError extends Error {
  readonly transient = true;
}

/** The AI provider rejected the request in a way retrying won't fix (bad key, bad request). */
export class AiConfigError extends Error {}

export function l2Normalise(v: number[]): number[] {
  const norm = Math.hypot(...v);
  return norm > 0 ? v.map((x) => x / norm) : v;
}
