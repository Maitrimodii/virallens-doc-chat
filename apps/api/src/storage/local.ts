import { createReadStream } from 'node:fs';
import { access, copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { Storage } from './storage.js';

export class LocalDiskStorage implements Storage {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  private pathFor(key: string): string {
    const full = path.resolve(this.root, key);
    // Keys are server-generated, but refuse anything that escapes the root regardless.
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }

  async put(key: string, sourcePath: string): Promise<void> {
    const dest = this.pathFor(key);
    await mkdir(path.dirname(dest), { recursive: true });
    // copy, not rename: the temp dir may be on a different filesystem (Docker volume).
    await copyFile(sourcePath, dest);
  }

  async get(key: string): Promise<Readable> {
    const file = this.pathFor(key);
    await access(file);
    return createReadStream(file);
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }
}
