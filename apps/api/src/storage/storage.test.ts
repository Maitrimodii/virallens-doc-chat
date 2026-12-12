import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LocalDiskStorage } from './local.js';
import { S3Storage } from './s3.js';
import type { Storage } from './storage.js';

/**
 * The contract every storage driver must meet. Local disk always runs; S3 runs when
 * S3_TEST_ENDPOINT points at an S3-compatible server, e.g. MinIO:
 *   docker compose --profile s3 up -d minio
 *   S3_TEST_ENDPOINT=http://localhost:9000 npm test -w @virallens/api -- storage
 */
const s3Endpoint = process.env.S3_TEST_ENDPOINT;

const drivers: [string, () => Storage][] = [
  ['local disk', () => new LocalDiskStorage(mkdtempSync(path.join(os.tmpdir(), 'storage-test-')))],
];
if (s3Endpoint) {
  drivers.push([
    `S3 (${s3Endpoint})`,
    () =>
      new S3Storage({
        endpoint: s3Endpoint,
        bucket: process.env.S3_TEST_BUCKET ?? 'doc-chat-test',
        region: 'auto',
        accessKeyId: process.env.S3_TEST_ACCESS_KEY_ID ?? 'minioadmin',
        secretAccessKey: process.env.S3_TEST_SECRET_ACCESS_KEY ?? 'minioadmin',
        forcePathStyle: true,
      }),
  ]);
}

function tempFile(content: Buffer | string): string {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'storage-src-')), 'upload.bin');
  writeFileSync(file, content);
  return file;
}

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(Buffer.from(part as Buffer));
  return Buffer.concat(parts);
}

describe.each(drivers)('storage contract: %s', (_name, make) => {
  const storage = make();
  const key = () => `users/${randomUUID()}/${randomUUID()}/${randomUUID()}.pdf`;

  it('stores a file and reads back the same bytes', async () => {
    const k = key();
    const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251));
    await storage.put(k, tempFile(bytes));
    expect(await storage.exists(k)).toBe(true);
    expect((await readAll(await storage.get(k))).equals(bytes)).toBe(true);
    await storage.delete(k);
  });

  it('reports a missing file as ENOENT on get, and false on exists', async () => {
    const k = key();
    expect(await storage.exists(k)).toBe(false);
    await expect(storage.get(k)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('delete removes the file and is idempotent', async () => {
    const k = key();
    await storage.put(k, tempFile('hello'));
    await storage.delete(k);
    expect(await storage.exists(k)).toBe(false);
    await expect(storage.delete(k)).resolves.toBeUndefined();
  });

  it('refuses keys that try to leave their place', async () => {
    for (const bad of ['../etc/passwd', 'users/../../x', '/abs/key'])
      await expect(storage.put(bad, tempFile('x'))).rejects.toThrow(/Invalid storage key/);
  });
});
