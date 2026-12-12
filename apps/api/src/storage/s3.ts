import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Storage } from './storage.js';

export interface S3StorageOptions {
  bucket: string;
  /** Omit for AWS; R2 is https://<account-id>.r2.cloudflarestorage.com, MinIO http://host:9000. */
  endpoint?: string;
  /** "auto" for R2. */
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** bucket in the path, not the host name. MinIO needs it; R2 and AWS work either way. */
  forcePathStyle?: boolean;
}

/** S3 reports a missing object as 404 / NoSuchKey / NotFound depending on the call. */
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404;
}

/** The same error shape LocalDiskStorage gives, which ingestion treats as permanent. */
function missing(): NodeJS.ErrnoException {
  return Object.assign(new Error('Stored file not found'), { code: 'ENOENT' });
}

/**
 * Files in a private S3-compatible bucket (Cloudflare R2 in the hosted deployment).
 * Objects are never public: they are only read back through the authenticated
 * /versions/:id/file route, which streams them from here.
 */
export class S3Storage implements Storage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(opts: S3StorageOptions) {
    this.bucket = opts.bucket;
    this.client = new S3Client({
      endpoint: opts.endpoint,
      region: opts.region,
      forcePathStyle: opts.forcePathStyle ?? false,
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
      // R2 and MinIO don't implement the newer default request checksums.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  /** Keys are server-generated, but refuse anything path-like regardless. */
  private keyOf(key: string): string {
    if (!key || key.startsWith('/') || key.split('/').some((p) => p === '..' || p === '.' || !p))
      throw new Error('Invalid storage key');
    return key;
  }

  async put(key: string, sourcePath: string): Promise<void> {
    const { size } = await stat(sourcePath);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.keyOf(key),
        Body: createReadStream(sourcePath),
        ContentLength: size,
      }),
    );
  }

  async get(key: string): Promise<Readable> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.keyOf(key) }),
      );
      if (!res.Body) throw missing();
      return res.Body instanceof Readable
        ? res.Body
        : Readable.fromWeb(res.Body.transformToWebStream() as never);
    } catch (err) {
      if (isNotFound(err)) throw missing();
      throw err;
    }
  }

  /** Idempotent: S3 answers a delete of a missing key with success. */
  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.keyOf(key) }));
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.keyOf(key) }));
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }
}
