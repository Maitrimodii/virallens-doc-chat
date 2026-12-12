import { sql } from 'drizzle-orm';
import {
  bigint,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/**
 * Schema notes
 * - Every table holding user data has a `user_id` column with ON DELETE CASCADE,
 *   so isolation filters and account deletion never need multi-hop joins.
 * - Deleting a document cascades to versions → chunks. Stored files are removed by
 *   the app in the same request.
 * - Old versions are kept. Retrieval excludes them by joining on
 *   documents.current_version_id (see retrieval/retrieve.ts).
 */

/**
 * Size of chunks.embedding. Changing it needs a migration AND re-embedding every chunk, so
 * the EMBED_DIM setting is checked against it at boot (config/env.ts).
 */
export const EMBED_DIM = 768;

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  ...timestamps,
});

export const sessions = pgTable(
  'sessions',
  {
    /** sha256(token), never the raw token: a DB leak doesn't hand out live sessions. */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const versionStatus = pgEnum('version_status', [
  'queued',
  'parsing',
  'embedding',
  'ready',
  'failed',
]);

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** The only version retrieval may read. Null until the first version is ready. */
    currentVersionId: uuid('current_version_id').references(
      (): AnyPgColumn => documentVersions.id,
      { onDelete: 'set null' },
    ),
    ...timestamps,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('documents_user_idx').on(t.userId)],
);

export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    versionNo: integer('version_no').notNull(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    status: versionStatus('status').notNull().default('queued'),
    error: text('error'),
    pageCount: integer('page_count'),
    /**
     * Embedding model that produced this version's chunk vectors. Vectors from different
     * models aren't comparable, so vector search only uses versions embedded with the
     * configured model (see retrieval/retrieve.ts).
     */
    embeddingModel: text('embedding_model'),
    summary: text('summary'),
    suggestedQuestions: jsonb('suggested_questions').$type<string[]>(),
    // --- ingestion job state: the version row IS the job (see ingest/worker.ts) ---
    attempts: integer('attempts').notNull().default(0),
    /** Heartbeat while a worker processes the version; stale locks are recovered. */
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    /** Earliest time a queued (or retried) version may be picked up. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    /** 0-100, for the UI while processing. */
    progress: integer('progress').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('document_versions_doc_version_uq').on(t.documentId, t.versionNo),
    index('document_versions_user_idx').on(t.userId),
    index('document_versions_queue_idx')
      .on(t.nextAttemptAt)
      .where(sql`status = 'queued'`),
  ],
);

export const chunkKind = pgEnum('chunk_kind', ['text', 'table']);

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ord: integer('ord').notNull(),
    content: text('content').notNull(),
    kind: chunkKind('kind').notNull().default('text'),
    pageStart: integer('page_start'),
    pageEnd: integer('page_end'),
    sectionPath: text('section_path'),
    tokenCount: integer('token_count').notNull(),
    tsv: tsvector('tsv')
      .notNull()
      .generatedAlwaysAs(sql`to_tsvector('english', coalesce(section_path, '') || ' ' || content)`),
    embedding: vector('embedding', { dimensions: EMBED_DIM }),
  },
  (t) => [
    index('chunks_user_version_idx').on(t.userId, t.versionId),
    index('chunks_tsv_idx').using('gin', t.tsv),
    index('chunks_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('New chat'),
    /** Null = search all of the user's documents. */
    documentScope: uuid('document_scope').array(),
    ...timestamps,
    /** Bumped on every new message, so the sidebar can sort by activity. */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('conversations_user_idx').on(t.userId, t.updatedAt)],
);

export interface Citation {
  n: number;
  chunkId: string | null;
  documentId: string;
  versionId: string;
  versionNo: number;
  title: string;
  page: number | null;
  section: string | null;
  /** Set to null when the source document is deleted. */
  snippet: string | null;
  /** Verified excerpts the answer relied on. Absent on answers from before quotes were checked. */
  quotes?: string[];
  deleted?: boolean;
}

export const messageRole = pgEnum('message_role', ['user', 'assistant']);
/** Assistant messages only: was the question answered, abstained on, or did generation fail? */
export const messageOutcome = pgEnum('message_outcome', ['answered', 'abstained', 'failed']);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /**
     * Total order of messages: a question and its answer are inserted in one transaction,
     * under the conversation's row lock, so seq follows the conversation exactly. Timestamps
     * can tie (two exchanges in one millisecond); seq can't. Also the cursor for paging.
     */
    seq: bigint('seq', { mode: 'number' }).generatedByDefaultAsIdentity().notNull(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: messageRole('role').notNull(),
    content: text('content').notNull(),
    citations: jsonb('citations').$type<Citation[]>().notNull().default([]),
    outcome: messageOutcome('outcome'),
    /** Machine-readable reason for an abstention or failure (e.g. no_relevant_sources, temporary). */
    reason: text('reason'),
    ...timestamps,
  },
  (t) => [
    index('messages_conversation_seq_idx').on(t.conversationId, t.seq),
    // Deleting a document redacts the answers that cited it (citations @> [{documentId}]);
    // without this, every delete scanned the whole messages table.
    index('messages_citations_idx').using('gin', t.citations.op('jsonb_path_ops')),
  ],
);

/**
 * Stored files whose database rows are gone but which may still be in storage. Keys are
 * written in the same transaction that deletes the rows, so a failed removal or a crash
 * right after the commit can't leave a file behind for good: the worker's sweep retries
 * them. Storage keys only, and no user_id foreign key on purpose: a pending removal must
 * outlive the rows it came from.
 */
export const pendingFileDeletions = pgTable('pending_file_deletions', {
  storageKey: text('storage_key').primaryKey(),
  attempts: integer('attempts').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
