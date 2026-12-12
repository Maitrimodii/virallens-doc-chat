import type { Env } from '../config/env.js';
import { logger } from '../logger.js';
import { GeminiEmbedder } from './gemini.js';
import { GeminiChatModel } from './gemini-chat.js';
import { AiConfigError, GenerationError, type ChatModel, type Embedder } from './types.js';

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
      embedder: {
        model: env.GEMINI_EMBED_MODEL,
        dimensions: env.EMBED_DIM,
        embedDocuments: missing,
        embedQuery: missing,
      },
      chat: {
        generateJson: async () => {
          throw new GenerationError('config', 'GEMINI_API_KEY is not set');
        },
      },
    };
  }
  const models = [
    { id: env.GEMINI_CHAT_MODEL, thinking: env.GEMINI_CHAT_THINKING },
    { id: env.GEMINI_FALLBACK_CHAT_MODEL, thinking: env.GEMINI_FALLBACK_THINKING },
  ].filter((m, i, all) => m.id && all.findIndex((o) => o.id === m.id) === i);
  logger.info({ models }, 'Gemini generation models');
  return {
    embedder: new GeminiEmbedder({
      apiKey: env.GEMINI_API_KEY,
      embedModel: env.GEMINI_EMBED_MODEL,
      dimensions: env.EMBED_DIM,
      embedTokensPerMinute: env.EMBED_TOKENS_PER_MINUTE,
    }),
    chat: new GeminiChatModel({
      apiKey: env.GEMINI_API_KEY,
      models,
      timeoutMs: env.GEMINI_TIMEOUT_MS,
      deadlineMs: env.GEMINI_DEADLINE_MS,
    }),
  };
}
