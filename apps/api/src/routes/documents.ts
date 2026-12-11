import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { MAX_TITLE_LENGTH, noNul } from '@virallens/shared';
import { currentUser, requireAuth } from '../auth/middleware.js';
import { HttpError, notFound } from '../http/errors.js';
import { idParam } from '../http/params.js';
import { findVersion, getDocument, listDocuments } from '../repos/documents.js';
import {
  addVersion,
  createDocument,
  removeDocument,
  type DocumentServiceDeps,
} from '../documents/service.js';

const uploadFields = z.object({
  title: z.string().max(MAX_TITLE_LENGTH).refine(noNul).optional(),
});

export function documentsRouter(
  deps: DocumentServiceDeps,
  opts: { maxUploadBytes: number; uploadRateLimit: number },
): Router {
  const router = Router();
  const auth = requireAuth(deps.db);

  // Each upload costs storage and embedding quota; cap them per account. Runs before
  // multer, so a limited request is rejected before its body is written to disk.
  const uploadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: opts.uploadRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `upload:${currentUser(req).id}`,
    message: { error: 'Upload limit reached. Please wait a while before uploading more files.' },
  });

  const tmpDir = path.join(os.tmpdir(), 'doc-chat-uploads');
  mkdirSync(tmpDir, { recursive: true });
  const receive = multer({
    dest: tmpDir,
    limits: { fileSize: opts.maxUploadBytes, files: 1, fields: 5, fieldSize: 10_000 },
    defParamCharset: 'utf8',
  }).single('file');
  /**
   * Receives the file into a temp dir, and deletes it once the response is done, however the
   * request ended: a handler that throws before withUpload (a bad title or id) would
   * otherwise leave it on disk.
   */
  const upload: RequestHandler = (req, res, next) =>
    receive(req, res, (err?: unknown) => {
      const file = req.file;
      if (file) res.on('close', () => void unlink(file.path).catch(() => undefined));
      next(err);
    });

  /** Runs the handler with the uploaded temp file, and always deletes the temp file. */
  async function withUpload<T>(
    req: Request,
    handler: (file: Express.Multer.File) => Promise<T>,
  ): Promise<T> {
    const file = req.file;
    if (!file) throw new HttpError(400, 'Attach a file in the "file" field.');
    try {
      return await handler(file);
    } finally {
      await unlink(file.path).catch(() => undefined);
    }
  }

  router.get('/documents', auth, async (req, res) => {
    res.json({ documents: await listDocuments(deps.db, currentUser(req).id) });
  });

  router.post('/documents', auth, uploadLimiter, upload, async (req, res) => {
    const { title } = uploadFields.parse(req.body ?? {});
    const doc = await withUpload(req, (file) =>
      createDocument(deps, currentUser(req).id, file, title),
    );
    res.status(202).json({ document: doc });
  });

  router.get('/documents/:id', auth, async (req, res) => {
    const doc = await getDocument(deps.db, currentUser(req).id, idParam(req, 'id'));
    if (!doc) throw notFound('Document not found');
    res.json({ document: doc });
  });

  router.post('/documents/:id/versions', auth, uploadLimiter, upload, async (req, res) => {
    const documentId = idParam(req, 'id');
    const doc = await withUpload(req, (file) =>
      addVersion(deps, currentUser(req).id, documentId, file),
    );
    res.status(202).json({ document: doc });
  });

  router.delete('/documents/:id', auth, async (req, res) => {
    await removeDocument(deps, currentUser(req).id, idParam(req, 'id'));
    res.status(204).end();
  });

  router.get('/versions/:id/file', auth, async (req, res) => {
    const version = await findVersion(deps.db, currentUser(req).id, idParam(req, 'id'));
    if (!version) throw notFound('File not found');
    const stream = await deps.storage.get(version.storageKey).catch(() => {
      throw notFound('File not found');
    });
    const isPdf = version.mimeType === 'application/pdf';
    const isText = version.mimeType.startsWith('text/');
    res.setHeader('Content-Type', isText ? 'text/plain; charset=utf-8' : version.mimeType);
    res.setHeader('Content-Length', String(version.sizeBytes));
    res.setHeader(
      'Content-Disposition',
      `${isPdf || isText ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(version.filename)}`,
    );
    // User files are untrusted: never let them run script in our origin, never cache them in shared caches.
    res.setHeader(
      'Content-Security-Policy',
      "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    );
    res.setHeader('Cache-Control', 'private, no-store');
    stream.on('error', (err) => {
      req.log.error({ err }, 'file stream failed');
      res.destroy(err);
    });
    stream.pipe(res);
  });

  return router;
}
