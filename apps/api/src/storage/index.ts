import type { Env } from '../config/env.js';
import { LocalDiskStorage } from './local.js';
import { S3Storage } from './s3.js';
import type { Storage } from './storage.js';

export type { Storage } from './storage.js';

export function createStorage(env: Env): Storage {
  if (env.STORAGE_DRIVER === 's3') {
    // loadEnv has checked these are set.
    return new S3Storage({
      bucket: env.S3_BUCKET!,
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID!,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });
  }
  // A new driver must make get() of a missing key fail with code ENOENT, which ingestion
  // treats as permanent.
  return new LocalDiskStorage(env.LOCAL_STORAGE_DIR);
}
