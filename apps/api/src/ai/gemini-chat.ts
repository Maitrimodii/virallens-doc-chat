import {
  ApiError,
  GoogleGenAI,
  ThinkingLevel as SdkThinkingLevel,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import { z } from 'zod';
import { logger } from '../logger.js';
import { CircuitBreaker, type BreakerOptions } from './circuit-breaker.js';
import {
  GenerationError,
  type ChatModel,
  type GenerationErrorKind,
  type JsonRequest,
  type JsonResult,
  type ThinkingLevel,
  type TokenUsage,
} from './types.js';

/**
 * Gemini JSON generation with bounded retries, model fallback and strict output checks.
 *
 * Policy (from Google's API docs and our own measurements, see docs/decisions.md):
 * - 429 / 5xx / network / timeout: retry the SAME model with exponential backoff and
 *   jitter, a bounded number of times, then fall back to the next model.
 * - 404 (model retired/unknown) and 400 (request invalid for this model): never retry
 *   the same model; try the next model once, since it may accept the request.
 * - 401 / 403: a key problem. Every model would fail the same way, so stop at once.
 * - A reply cut off at MAX_TOKENS, empty, malformed, failing the schema, or failing the
 *   caller's validation (e.g. invented citation ids) is never returned: try the next model.
 * - A safety/recitation block is final: another model won't make the content acceptable.
 * - A model that keeps failing with 429/5xx, or asks for a long cool-down, is skipped for a
 *   while (circuit breaker, per model), so questions fail fast instead of waiting out the
 *   deadline when the quota is gone. If every model is cooling down, no call is made at all.
 * The SDK's own retry layer stays disabled so retries are counted in one place only.
 */

export interface ModelChoice {
  id: string;
  thinking: ThinkingLevel;
}

export type GenerateFn = (params: GenerateContentParameters) => Promise<GenerateContentResponse>;

export interface GeminiChatOptions {
  apiKey?: string;
  /** Tried in order: primary first, then fallbacks. */
  models: ModelChoice[];
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Overall limit across all attempts and models; no new attempt starts after it. */
  deadlineMs?: number;
  /** Extra attempts on the same model for transient errors: primary is brief, the last model gets more. */
  primaryRetries?: number;
  finalRetries?: number;
  /** Longest we'll wait before retrying the same model; beyond this we fall back instead. */
  maxRetryDelayMs?: number;
  /** Per-model circuit breaker settings. */
  breaker?: BreakerOptions;
  /** Injection points for tests. */
  generate?: GenerateFn;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const SDK_THINKING: Record<ThinkingLevel, SdkThinkingLevel> = {
  minimal: SdkThinkingLevel.MINIMAL,
  low: SdkThinkingLevel.LOW,
  medium: SdkThinkingLevel.MEDIUM,
  high: SdkThinkingLevel.HIGH,
};

/** Finish reasons meaning the content itself was refused; retrying elsewhere won't help. */
const BLOCKED_FINISH = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'LANGUAGE',
]);

/** Gemini's 429/503 bodies may say how long to wait, e.g. "retryDelay": "17s". */
export function suggestedRetryDelayMs(err: unknown): number | null {
  const m = String((err as Error)?.message ?? '').match(/retry(?:Delay"?:\s*"|\s+in\s+)([\d.]+)s/i);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

function classifyApiError(err: unknown): GenerationErrorKind {
  if (err instanceof GenerationError) return err.kind;
  const status = err instanceof ApiError ? err.status : undefined;
  if (status === undefined) return 'unavailable'; // network error, timeout, abort
  if (status === 429) return 'rate_limited';
  if (status === 404) return 'model_not_found';
  if (status === 401 || status === 403) return 'config';
  if (status === 408 || status >= 500) return 'unavailable';
  return 'bad_request';
}

/** Kinds worth another attempt on the same model. */
const RETRY_SAME_MODEL = new Set<GenerationErrorKind>(['rate_limited', 'unavailable']);
/** Kinds that end the whole request: no point trying another model. */
const STOP_ALL = new Set<GenerationErrorKind>(['config', 'blocked']);

function usageOf(res: GenerateContentResponse): TokenUsage {
  const u = res.usageMetadata;
  return {
    prompt: u?.promptTokenCount ?? 0,
    output: u?.candidatesTokenCount ?? 0,
    thoughts: u?.thoughtsTokenCount ?? 0,
    total: u?.totalTokenCount ?? 0,
  };
}

/** JSON Schema for Gemini's responseJsonSchema: the subset it accepts, no $schema key. */
function toGeminiSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

export class GeminiChatModel implements ChatModel {
  private readonly generate: GenerateFn;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(private readonly opts: GeminiChatOptions) {
    if (opts.models.length === 0) throw new Error('GeminiChatModel needs at least one model');
    if (opts.generate) {
      this.generate = opts.generate;
    } else {
      const ai = new GoogleGenAI({ apiKey: opts.apiKey });
      this.generate = (params) => ai.models.generateContent(params);
    }
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts.random ?? Math.random;
  }

  private breakerFor(model: string): CircuitBreaker {
    let breaker = this.breakers.get(model);
    if (!breaker) {
      breaker = new CircuitBreaker(this.opts.breaker);
      this.breakers.set(model, breaker);
    }
    return breaker;
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<JsonResult<T>> {
    const models = this.opts.models;
    const jsonSchema = toGeminiSchema(req.schema);
    let calls = 0;
    let last: GenerationError | undefined;
    const deadline = Date.now() + (this.opts.deadlineMs ?? 40_000);

    for (const [index, model] of models.entries()) {
      const isLast = index === models.length - 1;
      const retries = isLast ? (this.opts.finalRetries ?? 2) : (this.opts.primaryRetries ?? 1);
      const breaker = this.breakerFor(model.id);

      for (let attempt = 0; attempt <= retries; attempt++) {
        if (breaker.isOpen()) {
          logger.warn(
            { purpose: req.purpose, model: model.id, retryInMs: breaker.remainingMs() },
            'Gemini model skipped: cooling down after repeated failures',
          );
          break;
        }
        const remaining = deadline - Date.now();
        if (remaining < 1000) {
          throw (
            last ??
            new GenerationError('unavailable', `Gemini ${req.purpose} timed out before any attempt`)
          );
        }
        calls++;
        const started = Date.now();
        try {
          const res = await this.generate({
            model: model.id,
            contents: req.prompt,
            config: {
              systemInstruction: req.system,
              responseMimeType: 'application/json',
              responseJsonSchema: jsonSchema,
              maxOutputTokens: req.maxOutputTokens,
              thinkingConfig: { thinkingLevel: SDK_THINKING[model.thinking] },
              // No temperature: Gemini 3.6+ ignores it and Google warns it will become a 400.
              httpOptions: {
                timeout: Math.min(this.opts.timeoutMs ?? 15_000, remaining),
                retryOptions: undefined,
              },
            },
          });
          const data = this.readReply(res, req, model.id, Date.now() - started);
          breaker.succeeded();
          return {
            data,
            meta: {
              model: model.id,
              finishReason: res.candidates?.[0]?.finishReason ?? 'UNKNOWN',
              calls,
              fallbackUsed: index > 0,
              usage: usageOf(res),
            },
          };
        } catch (err) {
          const kind = classifyApiError(err);
          last =
            err instanceof GenerationError
              ? err
              : new GenerationError(kind, `Gemini ${req.purpose} call failed (${kind})`, {
                  model: model.id,
                  status: err instanceof ApiError ? err.status : undefined,
                });
          logger.warn(
            {
              purpose: req.purpose,
              model: model.id,
              kind,
              status: last.details.status,
              // Which check rejected the reply. These messages carry ids and counts, never content.
              reason: kind === 'invalid_citations' ? last.message : undefined,
              attempt,
              ms: Date.now() - started,
            },
            'Gemini generation attempt failed',
          );
          if (STOP_ALL.has(kind)) throw last;
          if (!RETRY_SAME_MODEL.has(kind)) break;

          const suggested = suggestedRetryDelayMs(err);
          const maxDelay = this.opts.maxRetryDelayMs ?? 10_000;
          // A long cool-down (an exhausted quota) opens the breaker at once, for that long.
          const coolDown = suggested !== null && suggested > maxDelay;
          breaker.failed(coolDown ? suggested : undefined);
          if (coolDown || attempt === retries) break; // fall back instead
          const backoff = Math.min(maxDelay, 1000 * 2 ** attempt) * (0.5 + this.random());
          const wait = Math.min(maxDelay, suggested ?? backoff);
          // Only retry the same model if a full attempt still fits; otherwise use the time on the next model.
          if (Date.now() + wait + (this.opts.timeoutMs ?? 15_000) > deadline) break;
          await this.sleep(wait);
        }
      }
    }
    if (calls === 0) {
      throw new GenerationError(
        'rate_limited',
        `Gemini ${req.purpose}: every model is cooling down after repeated failures`,
      );
    }
    throw last ?? new GenerationError('unavailable', `Gemini ${req.purpose} failed`);
  }

  /** Turns a raw response into validated data, or throws a GenerationError explaining why not. */
  private readReply<T>(
    res: GenerateContentResponse,
    req: JsonRequest<T>,
    model: string,
    ms: number,
  ): T {
    const candidate = res.candidates?.[0];
    const finish = candidate?.finishReason ?? 'UNKNOWN';
    const usage = usageOf(res);
    const stage = res.modelStatus?.modelStage;
    logger.info(
      { purpose: req.purpose, model, modelVersion: res.modelVersion, finish, usage, ms },
      'Gemini generation',
    );
    if (stage && stage !== 'STABLE' && stage !== 'MODEL_STAGE_UNSPECIFIED') {
      logger.warn(
        { model, stage, retirementTime: res.modelStatus?.retirementTime },
        'Gemini model is not stable; plan a migration',
      );
    }

    const fail = (kind: GenerationErrorKind, message: string) =>
      new GenerationError(kind, message, { model });
    const blockReason = res.promptFeedback?.blockReason;
    if (blockReason) throw fail('blocked', `prompt blocked (${blockReason})`);
    if (BLOCKED_FINISH.has(finish)) throw fail('blocked', `response blocked (${finish})`);
    if (finish === 'MAX_TOKENS') {
      throw fail(
        'max_tokens',
        `output budget exhausted (thoughts=${usage.thoughts}, output=${usage.output})`,
      );
    }

    const text = res.text;
    if (!text || !text.trim()) throw fail('empty', `no text returned (finish=${finish})`);
    if (finish !== 'STOP') throw fail('bad_output', `unexpected finish reason ${finish}`);

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw fail('invalid_json', 'reply was not valid JSON');
    }
    const parsed = req.schema.safeParse(json);
    if (!parsed.success)
      throw fail(
        'invalid_schema',
        `reply did not match schema: ${parsed.error.issues[0]?.message}`,
      );
    req.validate?.(parsed.data);
    return parsed.data;
  }
}
