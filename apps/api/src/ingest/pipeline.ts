import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Embedder, ChatModel } from '../ai/types.js';
import type { Database } from '../db/client.js';
import { chunks as chunksTable, documentVersions, documents } from '../db/schema.js';
import type { Storage } from '../storage/index.js';
import { PermanentIngestError } from './blocks.js';
import { chunkBlocks } from './chunker.js';
import { parseDocument } from './parsers/index.js';
import { summarize } from './summarize.js';

export interface PipelineDeps {
  db: Database;
  storage: Storage;
  embedder: Embedder;
  llm: ChatModel;
}

const INSERT_BATCH = 200;

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of stream)
    parts.push(Buffer.isBuffer(part) ? part : Buffer.from(part as string));
  return Buffer.concat(parts);
}

/**
 * A claim on one version: the run that claimed it with this `attempts` value. When a job is
 * re-queued as stale (or retried) and claimed again, `attempts` moves on, so every write below
 * checks it and a run that lost its claim changes nothing.
 */
export interface Lease {
  versionId: string;
  attempts: number;
}

/** This run no longer owns the version: it was re-queued, claimed by another run, or deleted. */
export class LeaseLostError extends Error {
  constructor() {
    super('ingestion lease lost');
  }
}

const IN_PROGRESS = ['parsing', 'embedding'] as const;

/** Rows of this version that still belong to this run. */
export function ownedBy(lease: Lease) {
  return and(
    eq(documentVersions.id, lease.versionId),
    eq(documentVersions.attempts, lease.attempts),
    inArray(documentVersions.status, [...IN_PROGRESS]),
  );
}

/**
 * Updates progress and refreshes the lock heartbeat, so long jobs aren't mistaken for stale
 * ones. Throws LeaseLostError if this run no longer owns the version.
 */
export async function heartbeat(
  db: Database,
  lease: Lease,
  fields: Partial<typeof documentVersions.$inferInsert> = {},
) {
  const updated = await db
    .update(documentVersions)
    .set({ ...fields, lockedAt: sql`now()` })
    .where(ownedBy(lease))
    .returning({ id: documentVersions.id });
  if (updated.length === 0) throw new LeaseLostError();
}

/**
 * Turns one uploaded version into searchable chunks, then makes it the document's
 * current version. Steps: read file → parse → chunk → embed → store chunks →
 * summarise → activate (one transaction).
 *
 * Returns false if the version (or its document) was deleted while processing.
 */
export async function ingestVersion(deps: PipelineDeps, lease: Lease): Promise<boolean> {
  const { db } = deps;
  const { versionId } = lease;
  const [row] = await db
    .select({ version: documentVersions, title: documents.title })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(eq(documentVersions.id, versionId))
    .limit(1);
  if (!row) return false;
  const { version, title } = row;

  await heartbeat(db, lease, { status: 'parsing', progress: 5 });
  const data = await readAll(await deps.storage.get(version.storageKey));
  const parsed = await parseDocument(version.mimeType, data);
  const chunks = chunkBlocks(parsed.blocks, { title });
  if (chunks.length === 0) {
    throw new PermanentIngestError(
      "No readable text was found in this file, so there's nothing to search.",
    );
  }

  await heartbeat(db, lease, {
    status: 'embedding',
    progress: 15,
    pageCount: parsed.pageCount,
  });
  const batches = Math.max(1, Math.ceil(chunks.length / 50));
  let done = 0;
  const vectors = await deps.embedder.embedDocuments(
    chunks.map((c) => c.embedText),
    async () => {
      done++;
      await heartbeat(db, lease, { progress: 15 + Math.round((70 * done) / batches) });
    },
  );

  // Retries start clean: drop anything a previous attempt stored for this version. One
  // transaction, holding the version row, so two runs can never interleave their chunks.
  // Lock order: the document before the version, as a document delete does (it locks the
  // document, then cascades to versions). Inserting chunks needs a key-share lock on the
  // document anyway; holding the version while waiting for it would deadlock with a delete.
  await db.transaction(async (tx) => {
    const doc = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.id, version.documentId))
      .for('key share');
    if (doc.length === 0) throw new LeaseLostError();
    const owned = await tx
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .where(ownedBy(lease))
      .for('update');
    if (owned.length === 0) throw new LeaseLostError();
    await tx.delete(chunksTable).where(eq(chunksTable.versionId, versionId));
    for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
      await tx.insert(chunksTable).values(
        chunks.slice(i, i + INSERT_BATCH).map((c, k) => ({
          versionId,
          documentId: version.documentId,
          userId: version.userId,
          ord: c.ord,
          content: c.content,
          kind: c.kind,
          pageStart: c.pageStart,
          pageEnd: c.pageEnd,
          sectionPath: c.sectionPath,
          tokenCount: c.tokenCount,
          embedding: vectors[i + k]!,
        })),
      );
    }
  });
  await heartbeat(db, lease, { progress: 90 });

  const overview = await summarize(deps.llm, title, chunks);
  return activate(db, version.documentId, lease, version.versionNo, overview);
}

/**
 * Marks the version ready and, in the same transaction, points the document at it,
 * unless a newer version is already current (an older upload finishing late must
 * never replace a newer one).
 */
async function activate(
  db: Database,
  documentId: string,
  lease: Lease,
  versionNo: number,
  overview: { summary: string; suggestedQuestions: string[] } | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .select({ currentVersionId: documents.currentVersionId })
      .from(documents)
      .where(eq(documents.id, documentId))
      .for('update');
    if (!doc) return false;

    const updated = await tx
      .update(documentVersions)
      .set({
        status: 'ready',
        progress: 100,
        error: null,
        lockedAt: null,
        summary: overview?.summary ?? null,
        suggestedQuestions: overview?.suggestedQuestions ?? [],
      })
      .where(ownedBy(lease))
      .returning({ id: documentVersions.id });
    // Deleted, or this run lost its claim (the job was re-queued): leave it to its owner.
    if (updated.length === 0) return false;

    let makeCurrent = !doc.currentVersionId;
    if (doc.currentVersionId) {
      const [current] = await tx
        .select({ versionNo: documentVersions.versionNo })
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.id, doc.currentVersionId),
            eq(documentVersions.documentId, documentId),
          ),
        );
      makeCurrent = !current || current.versionNo < versionNo;
    }
    if (makeCurrent) {
      await tx
        .update(documents)
        .set({ currentVersionId: lease.versionId, updatedAt: sql`now()` })
        .where(eq(documents.id, documentId));
    }
    return true;
  });
}
