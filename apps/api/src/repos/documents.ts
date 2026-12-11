import { and, desc, eq, sql } from 'drizzle-orm';
import { SOURCE_DELETED_ANSWER } from '@virallens/shared';
import type {
  DocumentDetail,
  DocumentFormat,
  DocumentSummary,
  VersionInfo,
} from '@virallens/shared';
import type { Database } from '../db/client.js';
import { documentVersions, documents } from '../db/schema.js';
import { FORMAT_MIME } from '../documents/file-check.js';
import { scheduleFileRemoval } from '../storage/removal.js';

type VersionRow = typeof documentVersions.$inferSelect;
type DocumentRow = typeof documents.$inferSelect;

const MIME_FORMAT = Object.fromEntries(
  Object.entries(FORMAT_MIME).map(([format, mime]) => [mime, format]),
) as Record<string, DocumentFormat>;

function toVersionInfo(v: VersionRow, currentVersionId: string | null): VersionInfo {
  return {
    id: v.id,
    versionNo: v.versionNo,
    filename: v.filename,
    format: MIME_FORMAT[v.mimeType] ?? 'txt',
    sizeBytes: v.sizeBytes,
    status: v.status,
    error: v.error,
    pageCount: v.pageCount,
    progress: v.progress,
    createdAt: v.createdAt.toISOString(),
    isCurrent: v.id === currentVersionId,
  };
}

/** `versions` must be this document's versions, newest first, and non-empty. */
function toSummary(doc: DocumentRow, versions: VersionRow[]): DocumentSummary {
  const current = versions.find((v) => v.id === doc.currentVersionId) ?? null;
  return {
    id: doc.id,
    title: doc.title,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    currentVersion: current ? toVersionInfo(current, doc.currentVersionId) : null,
    latestVersion: toVersionInfo(versions[0]!, doc.currentVersionId),
    versionCount: versions.length,
  };
}

export async function listDocuments(db: Database, userId: string): Promise<DocumentSummary[]> {
  const [docs, versions] = await Promise.all([
    db
      .select()
      .from(documents)
      .where(eq(documents.userId, userId))
      .orderBy(desc(documents.updatedAt)),
    db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.userId, userId))
      .orderBy(desc(documentVersions.versionNo)),
  ]);
  const byDoc = new Map<string, VersionRow[]>();
  for (const v of versions) {
    const list = byDoc.get(v.documentId) ?? [];
    list.push(v);
    byDoc.set(v.documentId, list);
  }
  return docs.flatMap((d) => {
    const vs = byDoc.get(d.id);
    return vs?.length ? [toSummary(d, vs)] : [];
  });
}

export async function getDocument(
  db: Database,
  userId: string,
  documentId: string,
): Promise<DocumentDetail | null> {
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .limit(1);
  if (!doc) return null;
  const versions = await db
    .select()
    .from(documentVersions)
    .where(and(eq(documentVersions.documentId, doc.id), eq(documentVersions.userId, userId)))
    .orderBy(desc(documentVersions.versionNo));
  if (versions.length === 0) return null;
  const current = versions.find((v) => v.id === doc.currentVersionId);
  return {
    ...toSummary(doc, versions),
    summary: current?.summary ?? null,
    suggestedQuestions: current?.suggestedQuestions ?? [],
    versions: versions.map((v) => toVersionInfo(v, doc.currentVersionId)),
  };
}

export async function documentExists(
  db: Database,
  userId: string,
  documentId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

export async function findVersion(db: Database, userId: string, versionId: string) {
  const [row] = await db
    .select()
    .from(documentVersions)
    .where(and(eq(documentVersions.id, versionId), eq(documentVersions.userId, userId)))
    .limit(1);
  return row ?? null;
}

export interface NewVersion {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
}

export async function insertDocumentWithFirstVersion(
  db: Database,
  userId: string,
  documentId: string,
  title: string,
  version: NewVersion,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(documents).values({ id: documentId, userId, title });
    await tx.insert(documentVersions).values({ ...version, documentId, userId, versionNo: 1 });
  });
}

export type AddVersionResult = { ok: true } | { ok: false; reason: 'not_found' | 'duplicate' };

/**
 * Appends version N+1. The document row is locked so concurrent uploads get
 * distinct version numbers. A file identical to the newest version is rejected.
 * The new version does NOT become current here: that only happens once it is fully ingested.
 */
export async function insertNextVersion(
  db: Database,
  userId: string,
  documentId: string,
  version: NewVersion,
): Promise<AddVersionResult> {
  return db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
      .for('update');
    if (locked.length === 0) return { ok: false, reason: 'not_found' } as const;

    const [latest] = await tx
      .select({ versionNo: documentVersions.versionNo, sha256: documentVersions.sha256 })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.versionNo))
      .limit(1);
    if (latest?.sha256 === version.sha256) return { ok: false, reason: 'duplicate' } as const;

    await tx.insert(documentVersions).values({
      ...version,
      documentId,
      userId,
      versionNo: (latest?.versionNo ?? 0) + 1,
    });
    await tx
      .update(documents)
      .set({ updatedAt: sql`now()` })
      .where(eq(documents.id, documentId));
    return { ok: true } as const;
  });
}

/**
 * Deletes a document and everything derived from it, in one transaction:
 * - all versions, chunks and embeddings (FK cascade)
 * - quoted snippets in past chat messages (citations are kept as "source deleted")
 * - the document from any conversation's search scope
 * - its stored files, which are scheduled for removal in the same transaction
 * Returns the storage keys of the files the caller should now remove, or null if not found.
 */
export async function deleteDocument(
  db: Database,
  userId: string,
  documentId: string,
): Promise<string[] | null> {
  return db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
      .for('update');
    if (locked.length === 0) return null;

    const keys = await tx
      .select({ key: documentVersions.storageKey })
      .from(documentVersions)
      .where(and(eq(documentVersions.documentId, documentId), eq(documentVersions.userId, userId)));
    await scheduleFileRemoval(
      tx,
      keys.map((k) => k.key),
    );

    // Answers derived from this document go with it: text, citations, snippets and titles.
    // A failed reply's citations are passages shown in place of an answer: only those go.
    const cites = sql`user_id = ${userId} AND citations @> ${JSON.stringify([{ documentId }])}::jsonb`;
    await tx.execute(sql`
      UPDATE messages
      SET content = ${SOURCE_DELETED_ANSWER}, citations = '[]'::jsonb, reason = 'source_deleted'
      WHERE ${cites} AND outcome IS DISTINCT FROM 'failed'
    `);
    await tx.execute(sql`
      UPDATE messages
      SET citations = (
        SELECT coalesce(jsonb_agg(p ORDER BY n), '[]'::jsonb)
        FROM jsonb_array_elements(citations) WITH ORDINALITY AS e(p, n)
        WHERE p->>'documentId' <> ${documentId}
      )
      WHERE ${cites} AND outcome = 'failed'
    `);

    await tx.execute(sql`
      UPDATE conversations
      SET document_scope = array_remove(document_scope, ${documentId}::uuid)
      WHERE user_id = ${userId} AND ${documentId}::uuid = ANY(document_scope)
    `);

    await tx
      .delete(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)));
    return keys.map((k) => k.key);
  });
}
