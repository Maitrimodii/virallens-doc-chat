import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { DocumentDetail } from '@virallens/shared';
import type { Database } from '../db/client.js';
import type { IngestQueue } from '../ingest/queue.js';
import type { Storage } from '../storage/index.js';
import { removeFileNow, removeScheduledFiles } from '../storage/removal.js';
import { HttpError, notFound } from '../http/errors.js';
import { logger } from '../logger.js';
import {
  deleteDocument,
  documentExists,
  getDocument,
  insertDocumentWithFirstVersion,
  insertNextVersion,
  type NewVersion,
} from '../repos/documents.js';
import {
  FORMAT_MIME,
  cleanFilename,
  detectFormat,
  extensionFor,
  titleFromFilename,
} from './file-check.js';

export interface DocumentServiceDeps {
  db: Database;
  storage: Storage;
  queue: IngestQueue;
}

export interface Upload {
  /** Temp path written by multer. The caller deletes it afterwards. */
  path: string;
  originalname: string;
  size: number;
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
}

/** Validates the upload and copies it into storage. Returns the version row to insert. */
async function storeUpload(
  { storage }: DocumentServiceDeps,
  userId: string,
  documentId: string,
  upload: Upload,
): Promise<NewVersion> {
  if (upload.size === 0) throw new HttpError(400, 'The file is empty.');
  const filename = cleanFilename(upload.originalname);
  const format = await detectFormat(upload.path, filename);
  const id = randomUUID();
  const storageKey = `users/${userId}/${documentId}/${id}${extensionFor(format)}`;
  const sha256 = await sha256File(upload.path);
  await storage.put(storageKey, upload.path);
  return {
    id,
    filename,
    mimeType: FORMAT_MIME[format],
    sizeBytes: upload.size,
    sha256,
    storageKey,
  };
}

async function enqueue(queue: IngestQueue, versionId: string) {
  try {
    await queue.enqueue(versionId);
  } catch (err) {
    // The version stays "queued"; the ingestion worker's recovery sweep picks it up.
    logger.error({ err, versionId }, 'failed to enqueue ingestion');
  }
}

export async function createDocument(
  deps: DocumentServiceDeps,
  userId: string,
  upload: Upload,
  title?: string,
): Promise<DocumentDetail> {
  const documentId = randomUUID();
  const version = await storeUpload(deps, userId, documentId, upload);
  try {
    await insertDocumentWithFirstVersion(
      deps.db,
      userId,
      documentId,
      title?.trim() || titleFromFilename(version.filename),
      version,
    );
  } catch (err) {
    await removeFileNow(deps.db, deps.storage, version.storageKey);
    throw err;
  }
  await enqueue(deps.queue, version.id);
  return (await getDocument(deps.db, userId, documentId))!;
}

export async function addVersion(
  deps: DocumentServiceDeps,
  userId: string,
  documentId: string,
  upload: Upload,
): Promise<DocumentDetail> {
  // Cheap ownership check before writing anything to storage.
  if (!(await documentExists(deps.db, userId, documentId))) throw notFound('Document not found');
  const version = await storeUpload(deps, userId, documentId, upload);
  let result;
  try {
    result = await insertNextVersion(deps.db, userId, documentId, version);
  } catch (err) {
    await removeFileNow(deps.db, deps.storage, version.storageKey);
    throw err;
  }
  if (!result.ok) {
    await removeFileNow(deps.db, deps.storage, version.storageKey);
    if (result.reason === 'duplicate') {
      throw new HttpError(
        409,
        'This file is identical to the latest version, so no new version was created.',
      );
    }
    throw notFound('Document not found');
  }
  await enqueue(deps.queue, version.id);
  return (await getDocument(deps.db, userId, documentId))!;
}

export async function removeDocument(
  deps: DocumentServiceDeps,
  userId: string,
  documentId: string,
): Promise<void> {
  const keys = await deleteDocument(deps.db, userId, documentId);
  if (!keys) throw notFound('Document not found');
  // The rows are gone and the files are scheduled for removal in the same transaction.
  // Remove them now; any that fail are retried by the worker's sweep.
  await removeScheduledFiles(deps.db, deps.storage, keys);
}
