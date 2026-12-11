import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { SOURCE_DELETED_ANSWER } from '@virallens/shared';
import type {
  ChatMessage,
  CitationInfo,
  ConversationSummary,
  MessageOutcome,
} from '@virallens/shared';
import type { Database } from '../db/client.js';
import { conversations, documents, messages, type Citation } from '../db/schema.js';

/** Every function takes userId first and filters by it: a miss means "not found". */

type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

export const DEFAULT_CONVERSATION_TITLE = 'New chat';
const RETRYABLE_REASONS = new Set(['temporary', 'unverifiable']);

function toSummary(c: ConversationRow): ConversationSummary {
  return {
    id: c.id,
    title: c.title,
    documentIds: c.documentScope,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

function toCitationInfo(c: Citation, currentVersions: Map<string, string | null>): CitationInfo {
  const deleted = c.deleted === true || !currentVersions.has(c.documentId);
  return {
    n: c.n,
    documentId: c.documentId,
    versionId: c.versionId,
    versionNo: c.versionNo,
    title: c.title,
    page: c.page,
    section: c.section,
    snippet: deleted ? null : c.snippet,
    quotes: deleted ? [] : (c.quotes ?? []),
    deleted,
    superseded: !deleted && currentVersions.get(c.documentId) !== c.versionId,
  };
}

function toChatMessage(m: MessageRow, currentVersions: Map<string, string | null>): ChatMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    outcome: m.outcome,
    reason: m.reason,
    retryable: m.outcome === 'failed' && RETRYABLE_REASONS.has(m.reason ?? ''),
    citations: m.citations.map((c) => toCitationInfo(c, currentVersions)),
    createdAt: m.createdAt.toISOString(),
  };
}

/** documentId → current version id, for the user's documents among `ids`. Missing = deleted. */
async function currentVersionsOf(
  db: Database,
  userId: string,
  ids: string[],
): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: documents.id, current: documents.currentVersionId })
    .from(documents)
    .where(and(eq(documents.userId, userId), inArray(documents.id, ids)));
  return new Map(rows.map((r) => [r.id, r.current]));
}

/** True if every id is one of the user's documents. */
export async function ownsAllDocuments(
  db: Database,
  userId: string,
  ids: string[],
): Promise<boolean> {
  if (ids.length === 0) return true;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(documents)
    .where(and(eq(documents.userId, userId), inArray(documents.id, ids)));
  return row!.n === ids.length;
}

export async function listConversations(
  db: Database,
  userId: string,
): Promise<ConversationSummary[]> {
  const rows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt));
  return rows.map(toSummary);
}

export async function findConversation(
  db: Database,
  userId: string,
  conversationId: string,
): Promise<ConversationSummary | null> {
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)));
  return row ? toSummary(row) : null;
}

export async function insertConversation(
  db: Database,
  userId: string,
  input: { title?: string; documentIds?: string[] | null },
): Promise<ConversationSummary> {
  const [row] = await db
    .insert(conversations)
    .values({
      userId,
      title: input.title ?? DEFAULT_CONVERSATION_TITLE,
      documentScope: input.documentIds ?? null,
    })
    .returning();
  return toSummary(row!);
}

export async function patchConversation(
  db: Database,
  userId: string,
  conversationId: string,
  input: { title?: string; documentIds?: string[] | null },
): Promise<ConversationSummary | null> {
  const [row] = await db
    .update(conversations)
    .set({
      ...(input.title !== undefined && { title: input.title }),
      ...(input.documentIds !== undefined && { documentScope: input.documentIds }),
    })
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
    .returning();
  return row ? toSummary(row) : null;
}

/** Deletes the conversation and (by cascade) its messages. False if not found. */
export async function deleteConversation(
  db: Database,
  userId: string,
  conversationId: string,
): Promise<boolean> {
  const rows = await db
    .delete(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
    .returning({ id: conversations.id });
  return rows.length > 0;
}

export async function listMessages(
  db: Database,
  userId: string,
  conversationId: string,
): Promise<ChatMessage[]> {
  const rows = await db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.userId, userId)))
    .orderBy(asc(messages.createdAt), asc(messages.role));
  const cited = [...new Set(rows.flatMap((m) => m.citations.map((c) => c.documentId)))];
  const current = await currentVersionsOf(db, userId, cited);
  return rows.map((m) => toChatMessage(m, current));
}

export interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * The last turns of a conversation, oldest first, for rewriting follow-up questions.
 * Failed and abstained replies are left out: they carry no information about the topic.
 */
export async function recentHistory(
  db: Database,
  userId: string,
  conversationId: string,
  limit: number,
): Promise<HistoryTurn[]> {
  const rows = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.userId, userId),
        sql`(${messages.role} = 'user' OR (${messages.outcome} = 'answered' AND ${messages.reason} IS NULL))`,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.role))
    .limit(limit);
  return rows.reverse();
}

export interface AssistantReply {
  content: string;
  outcome: MessageOutcome;
  reason: string | null;
  citations: Citation[];
}

/**
 * Stores a question and its reply in one transaction, bumps the conversation, and names
 * it after the first question. Null if the conversation was deleted meanwhile.
 *
 * Cited documents are locked FOR SHARE, so this can't interleave with a document delete:
 * either the delete commits first (we see the document gone and drop the answer here),
 * or it waits for us and then redacts the row we just wrote.
 */
export async function appendExchange(
  db: Database,
  userId: string,
  conversationId: string,
  question: string,
  reply: AssistantReply,
): Promise<{
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
  conversation: ConversationSummary;
} | null> {
  return db.transaction(async (tx) => {
    // Lock order matters: documents first, then the conversation, the same order a document
    // delete takes them (document, then the conversations scoped to it). The opposite order
    // deadlocks when a document is deleted while an answer citing it is being saved.
    const citedIds = [...new Set(reply.citations.map((c) => c.documentId))];
    const live = citedIds.length
      ? await tx
          .select({ id: documents.id, current: documents.currentVersionId })
          .from(documents)
          .where(and(eq(documents.userId, userId), inArray(documents.id, citedIds)))
          .for('share')
      : [];

    const [conv] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .for('update');
    if (!conv) return null;
    const current = new Map(live.map((d) => [d.id, d.current]));
    // A cited document was deleted while this answer was being generated: drop the answer,
    // exactly as the delete would have if it had committed a moment later.
    const sourceGone = reply.citations.some((c) => !current.has(c.documentId));
    const stored: AssistantReply = sourceGone
      ? { ...reply, content: SOURCE_DELETED_ANSWER, reason: 'source_deleted', citations: [] }
      : reply;

    const now = new Date();
    const [userRow] = await tx
      .insert(messages)
      .values({ conversationId, userId, role: 'user', content: question, createdAt: now })
      .returning();
    const [assistantRow] = await tx
      .insert(messages)
      .values({
        conversationId,
        userId,
        role: 'assistant',
        content: stored.content,
        outcome: stored.outcome,
        reason: stored.reason,
        citations: stored.citations,
        // Same timestamp as the question; ordering ties are broken by role ('user' < 'assistant').
        createdAt: now,
      })
      .returning();

    const [updated] = await tx
      .update(conversations)
      .set({
        updatedAt: now,
        ...(conv.title === DEFAULT_CONVERSATION_TITLE && { title: titleFrom(question) }),
      })
      .where(eq(conversations.id, conversationId))
      .returning();

    return {
      userMessage: toChatMessage(userRow!, current),
      assistantMessage: toChatMessage(assistantRow!, current),
      conversation: toSummary(updated!),
    };
  });
}

/** A conversation title from its first question: one line, at most ~60 characters. */
export function titleFrom(question: string): string {
  const line = question.replace(/\s+/g, ' ').trim();
  if (line.length <= 60) return line;
  const cut = line.slice(0, 60);
  const space = cut.lastIndexOf(' ');
  return `${space > 30 ? cut.slice(0, space) : cut}…`;
}
