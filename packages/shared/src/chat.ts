import { z } from 'zod';

/** Request/response contracts for conversations and messages. */

export const MAX_QUESTION_LENGTH = 2000;
export const MAX_SCOPE_DOCUMENTS = 50;
export const MAX_CONVERSATION_TITLE_LENGTH = 120;
/** Messages per page when opening a chat or scrolling back. Even: an exchange is 2 messages. */
export const MESSAGE_PAGE_SIZE = 50;
/** Conversations per page in the sidebar. */
export const CONVERSATION_PAGE_SIZE = 30;

/** ?before=<cursor>&limit=<n> on paged lists. Cursors are opaque: pass back what you got. */
export const pageQuerySchema = z.object({
  before: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * Replaces an answer whose source document was deleted: the answer was derived from that
 * document, so it goes too (reason "source_deleted"). The user's own question is kept.
 */
export const SOURCE_DELETED_ANSWER =
  'This answer was removed because a document it was based on has been deleted.';

/** Null (or omitted) = search all of the user's documents. */
const documentScope = z
  .array(z.uuid())
  .min(1, 'Choose at least one document, or search all documents.')
  .max(MAX_SCOPE_DOCUMENTS)
  .transform((ids) => [...new Set(ids)]);

/** Postgres text can't store NUL; reject it up front rather than fail (and log) a query. */
export const noNul = (s: string) => !s.includes('\u0000');
const NUL_MESSAGE = 'Remove the unsupported characters and try again.';

const title = z
  .string()
  .trim()
  .min(1)
  .max(MAX_CONVERSATION_TITLE_LENGTH)
  .refine(noNul, NUL_MESSAGE);

export const createConversationSchema = z.object({
  title: title.optional(),
  documentIds: documentScope.nullable().optional(),
});
export type CreateConversation = z.infer<typeof createConversationSchema>;

export const updateConversationSchema = z
  .object({ title: title.optional(), documentIds: documentScope.nullable().optional() })
  .refine((v) => v.title !== undefined || v.documentIds !== undefined, 'Nothing to update.');
export type UpdateConversation = z.infer<typeof updateConversationSchema>;

export const sendMessageSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Type a question.')
    .max(MAX_QUESTION_LENGTH, `Questions can be at most ${MAX_QUESTION_LENGTH} characters.`)
    .refine(noNul, NUL_MESSAGE),
});
export type SendMessage = z.infer<typeof sendMessageSchema>;

export interface CitationInfo {
  n: number;
  documentId: string;
  versionId: string;
  versionNo: number;
  title: string;
  page: number | null;
  section: string | null;
  /** Null once the source document has been deleted. */
  snippet: string | null;
  /** Excerpts of the source, checked to appear in it word for word, that the answer relied on. Empty once deleted. */
  quotes: string[];
  /** The source document was deleted after this answer was given. */
  deleted: boolean;
  /** The cited version is no longer the document's current version. */
  superseded: boolean;
}

export type MessageOutcome = 'answered' | 'abstained' | 'failed';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Assistant messages only. */
  outcome: MessageOutcome | null;
  /**
   * Assistant messages only. Abstained: no_documents | no_relevant_sources | not_in_sources | scope_empty.
   * Failed: temporary | configuration | blocked | unverifiable.
   * Any outcome: source_deleted, when a cited document was deleted and the answer redacted.
   */
  reason: string | null;
  /** True when a failed answer may succeed if the question is asked again. */
  retryable: boolean;
  /**
   * Answered: the sources the answer cites. Failed (unverifiable): the most relevant passages,
   * shown instead of an answer; they carry no quotes and back no claim.
   */
  citations: CitationInfo[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  /** Null = all documents. */
  documentIds: string[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  /** The latest page of messages, oldest first. */
  messages: ChatMessage[];
  /** Pass as ?before= to GET /conversations/:id/messages for older ones; null at the start. */
  olderCursor: string | null;
}

/** GET /conversations/:id/messages?before=… */
export interface MessagePage {
  messages: ChatMessage[];
  olderCursor: string | null;
}

/** GET /conversations?before=… : most recently active first. */
export interface ConversationPage {
  conversations: ConversationSummary[];
  /** Pass as ?before= for the next page; null when there are no more. */
  nextCursor: string | null;
}

export interface SendMessageResponse {
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
  conversation: ConversationSummary;
}
