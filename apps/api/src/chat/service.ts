import type { SendMessageResponse } from '@virallens/shared';
import { AiConfigError, GenerationError } from '../ai/types.js';
import { notFound } from '../http/errors.js';
import { logger } from '../logger.js';
import {
  appendExchange,
  findConversation,
  recentHistory,
  type AssistantReply,
} from '../repos/conversations.js';
import { answerQuestion, failure, MESSAGES, type AnswerDeps, type AnswerResult } from './answer.js';
import { condenseQuestion } from './condense.js';

/** Turns of history (questions + answered replies) used to rewrite a follow-up. */
const HISTORY_TURNS = 6;

function toReply(result: AnswerResult): AssistantReply {
  switch (result.kind) {
    case 'answered':
      return {
        content: result.answer,
        outcome: 'answered',
        reason: null,
        citations: result.citations,
      };
    case 'abstained':
      return {
        content: result.message,
        outcome: 'abstained',
        reason: result.reason,
        citations: [],
      };
    case 'failed':
      return {
        content: result.message,
        outcome: 'failed',
        reason: result.reason,
        citations: result.passages ?? [],
      };
  }
}

/**
 * One chat turn: (rewrite follow-up) → retrieve → answer → store question and reply together.
 * Failed turns are stored too, so the history shows what happened, but they are never fed
 * back to the model as context.
 */
export async function sendMessage(
  deps: AnswerDeps,
  userId: string,
  conversationId: string,
  question: string,
): Promise<SendMessageResponse> {
  const conversation = await findConversation(deps.db, userId, conversationId);
  if (!conversation) throw notFound('Conversation not found');

  const started = Date.now();
  const result = await runTurn(deps, userId, conversationId, conversation.documentIds, question);
  logger.info(
    {
      outcome: result.kind,
      reason: result.kind === 'answered' ? undefined : result.reason,
      citations: result.kind === 'answered' ? result.citations.length : 0,
      model: 'meta' in result ? result.meta?.model : undefined,
      ms: Date.now() - started,
    },
    'chat turn',
  );

  const saved = await appendExchange(deps.db, userId, conversationId, question, toReply(result));
  if (!saved) throw notFound('Conversation not found');
  return saved;
}

async function runTurn(
  deps: AnswerDeps,
  userId: string,
  conversationId: string,
  scope: string[] | null,
  question: string,
): Promise<AnswerResult> {
  // Every scoped document was deleted: say so, rather than "you have no documents".
  if (scope && scope.length === 0) {
    return { kind: 'abstained', reason: 'scope_empty', message: MESSAGES.scope_empty };
  }

  let standalone: string;
  try {
    const history = await recentHistory(deps.db, userId, conversationId, HISTORY_TURNS);
    standalone = await condenseQuestion(deps.llm, history, question);
  } catch (err) {
    if (!isModelError(err)) throw err;
    logger.warn({ err }, 'follow-up rewrite failed');
    return failure(err);
  }

  return answerQuestion(deps, { userId, question: standalone, documentIds: scope ?? undefined });
}

/** Database errors are server errors (500); only model errors become a "temporary" reply. */
function isModelError(err: unknown): boolean {
  return err instanceof GenerationError || err instanceof AiConfigError;
}
