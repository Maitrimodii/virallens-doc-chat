import { and, eq, sql } from 'drizzle-orm';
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

/** Updates progress and refreshes the lock heartbeat, so long jobs aren't mistaken for stale ones. */
async function heartbeat(
  db: Database,
  versionId: string,
  fields: Partial<typeof documentVersions.$inferInsert>,
) {
  await db
    .update(documentVersions)
    .set({ ...fields, lockedAt: sql`now()` })
    .where(eq(documentVersions.id, versionId));
}

/**
 * Turns one uploaded version into searchable chunks, then makes it the document's
 * current version. Steps: read file → parse → chunk → embed → store chunks →
 * summarise → activate (one transaction).
 *
 * Returns false if the version (or its document) was deleted while processing.
 */
export async function ingestVersion(deps: PipelineDeps, versionId: string): Promise<boolean> {
  const { db } = deps;
  const [row] = await db
    .select({ version: documentVersions, title: documents.title })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(eq(documentVersions.id, versionId))
    .limit(1);
  if (!row) return false;
  const { version, title } = row;

  await heartbeat(db, versionId, { status: 'parsing', progress: 5 });
  const data = await readAll(await deps.storage.get(version.storageKey));
  const parsed = await parseDocument(version.mimeType, data);
  const chunks = chunkBlocks(parsed.blocks, { title });
  if (chunks.length === 0) {
    throw new PermanentIngestError(
      "No readable text was found in this file, so there's nothing to search.",
    );
  }

  await heartbeat(db, versionId, {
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
      await heartbeat(db, versionId, { progress: 15 + Math.round((70 * done) / batches) });
    },
  );

  // Retries start clean: drop anything a previous attempt stored for this version.
  await db.delete(chunksTable).where(eq(chunksTable.versionId, versionId));
  for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
    await db.insert(chunksTable).values(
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
  await heartbeat(db, versionId, { progress: 90 });

  const overview = await summarize(deps.llm, title, chunks);
  return activate(db, version.documentId, versionId, version.versionNo, overview);
}

/**
 * Marks the version ready and, in the same transaction, points the document at it,
 * unless a newer version is already current (an older upload finishing late must
 * never replace a newer one).
 */
async function activate(
  db: Database,
  documentId: string,
  versionId: string,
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
      .where(eq(documentVersions.id, versionId))
      .returning({ id: documentVersions.id });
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
        .set({ currentVersionId: versionId, updatedAt: sql`now()` })
        .where(eq(documents.id, documentId));
    }
    return true;
  });
}
