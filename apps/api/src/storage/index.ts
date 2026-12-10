import type { Env } from '../config/env.js';
import { LocalDiskStorage } from './local.js';
import type { Storage } from './storage.js';

export type { Storage } from './storage.js';

export function createStorage(env: Env): Storage {
  if (env.STORAGE_DRIVER === 'local') return new LocalDiskStorage(env.LOCAL_STORAGE_DIR);
  // The hosted deployment's storage backend is chosen in the deployment milestone.
  throw new Error(`STORAGE_DRIVER=${env.STORAGE_DRIVER} is not implemented yet`);
}
