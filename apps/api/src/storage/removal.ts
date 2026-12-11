import { inArray, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { pendingFileDeletions } from '../db/schema.js';
import { logger } from '../logger.js';
import type { Storage } from './storage.js';

/** The database or an open transaction. */
type Executor = Pick<Database, 'insert'>;

/**
 * Records files that must be removed from storage. Call it inside the transaction that
 * deletes their rows, so the removal survives a crash between the commit and the delete.
 */
export async function scheduleFileRemoval(db: Executor, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await db
    .insert(pendingFileDeletions)
    .values(keys.map((storageKey) => ({ storageKey })))
    .onConflictDoNothing();
}

/**
 * Removes scheduled files from storage and forgets the ones that are gone. A file that
 * can't be removed stays scheduled for the next sweep. Never throws for a storage error.
 */
export async function removeScheduledFiles(
  db: Database,
  storage: Storage,
  keys: string[],
): Promise<{ removed: number; failed: number }> {
  const results = await Promise.allSettled(keys.map((key) => storage.delete(key)));
  const removed = keys.filter((_, i) => results[i]!.status === 'fulfilled');
  const failed = keys.filter((_, i) => results[i]!.status === 'rejected');
  if (removed.length)
    await db.delete(pendingFileDeletions).where(inArray(pendingFileDeletions.storageKey, removed));
  if (failed.length) {
    await db
      .update(pendingFileDeletions)
      .set({ attempts: sql`${pendingFileDeletions.attempts} + 1` })
      .where(inArray(pendingFileDeletions.storageKey, failed));
    results.forEach((r, i) => {
      if (r.status === 'rejected')
        logger.error({ err: r.reason, key: keys[i] }, 'failed to delete stored file; will retry');
    });
  }
  return { removed: removed.length, failed: failed.length };
}

/**
 * Removes one file now, e.g. an upload whose rows were never written. If that fails, it
 * is scheduled so the sweep finishes the job rather than leaving it in storage.
 */
export async function removeFileNow(db: Database, storage: Storage, key: string): Promise<void> {
  try {
    await storage.delete(key);
  } catch (err) {
    logger.error({ err, key }, 'failed to delete stored file; scheduled for retry');
    await scheduleFileRemoval(db, [key]);
  }
}

/** The sweep: retries scheduled removals, oldest first. Returns how many are still pending. */
export async function sweepScheduledFiles(
  db: Database,
  storage: Storage,
  batch = 100,
): Promise<number> {
  const rows = await db
    .select({ key: pendingFileDeletions.storageKey })
    .from(pendingFileDeletions)
    .orderBy(pendingFileDeletions.createdAt)
    .limit(batch);
  if (rows.length === 0) return 0;
  const { failed } = await removeScheduledFiles(
    db,
    storage,
    rows.map((r) => r.key),
  );
  return failed;
}
