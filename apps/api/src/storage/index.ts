import type { Env } from '../config/env.js';
import { LocalDiskStorage } from './local.js';
import type { Storage } from './storage.js';

export type { Storage } from './storage.js';

export function createStorage(env: Env): Storage {
  if (env.STORAGE_DRIVER === 'local') return new LocalDiskStorage(env.LOCAL_STORAGE_DIR);
  // loadEnv already rejects anything else; a new driver must make get() of a missing key
  // fail with code ENOENT, which ingestion treats as permanent.
  throw new Error(`STORAGE_DRIVER=${env.STORAGE_DRIVER} is not implemented`);
}
