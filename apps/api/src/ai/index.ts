import type { Env } from '../config/env.js';
import { logger } from '../logger.js';
import { GeminiChatModel, GeminiEmbedder } from './gemini.js';
import { AiConfigError, type ChatModel, type Embedder } from './types.js';

export * from './types.js';

export function createAi(env: Env): { embedder: Embedder; chat: ChatModel } {
  if (!env.GEMINI_API_KEY) {
    logger.warn(
      'GEMINI_API_KEY is not set: uploads will fail to process and chat will not work. See .env.example.',
    );
    const missing = async (): Promise<never> => {
      throw new AiConfigError('GEMINI_API_KEY is not set');
    };
    return {
      embedder: { dimensions: env.EMBED_DIM, embedDocuments: missing, embedQuery: missing },
      chat: { generateJson: missing },
    };
  }
  const opts = {
    apiKey: env.GEMINI_API_KEY,
    chatModel: env.GEMINI_CHAT_MODEL,
    fallbackChatModel: env.GEMINI_FALLBACK_CHAT_MODEL,
    embedModel: env.GEMINI_EMBED_MODEL,
    dimensions: env.EMBED_DIM,
    embedTokensPerMinute: env.EMBED_TOKENS_PER_MINUTE,
  };
  return { embedder: new GeminiEmbedder(opts), chat: new GeminiChatModel(opts) };
}
