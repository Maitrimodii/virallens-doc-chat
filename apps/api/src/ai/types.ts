/** Provider-neutral AI interfaces. Gemini implements them in production, fakes in tests. */

export interface Embedder {
  readonly dimensions: number;
  /** Embeds passages for storage. Returned vectors are L2-normalised. */
  embedDocuments(texts: string[], onBatch?: () => Promise<void>): Promise<number[][]>;
  /** Embeds a search query. Returned vector is L2-normalised. */
  embedQuery(text: string): Promise<number[]>;
}

export interface JsonRequest {
  system: string;
  prompt: string;
  /** JSON Schema for the response. */
  schema: Record<string, unknown>;
  maxOutputTokens?: number;
}

export interface ChatModel {
  generateJson(req: JsonRequest): Promise<unknown>;
}

/** An AI call failed in a way worth retrying later (rate limit, outage, network). */
export class TransientAiError extends Error {
  readonly transient = true;
}

/** The AI provider rejected the request in a way retrying won't fix (bad key, bad request). */
export class AiConfigError extends Error {}

export function l2Normalise(v: number[]): number[] {
  const norm = Math.hypot(...v);
  return norm > 0 ? v.map((x) => x / norm) : v;
}
