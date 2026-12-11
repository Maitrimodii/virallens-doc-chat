import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pendingFileDeletions } from '../db/schema.js';
import { removeDocument } from '../documents/service.js';
import { deleteDocument } from '../repos/documents.js';
import { makePdf } from '../test/fixtures.js';
import { signUp, useTestApp } from '../test/harness.js';
import { LocalDiskStorage } from './local.js';
import { removeFileNow, sweepScheduledFiles } from './removal.js';

const ctx = useTestApp();

/** The test app's storage, with deletes that fail while `broken` is set. */
class FlakyStorage extends LocalDiskStorage {
  broken = true;
  override async delete(key: string): Promise<void> {
    if (this.broken) throw new Error('EIO: disk unavailable');
    return super.delete(key);
  }
}

async function uploadPdf(email: string) {
  const { agent, user } = await signUp(ctx.app, email);
  const doc = (await agent.post('/documents').attach('file', makePdf('x'), 'x.pdf').expect(202))
    .body.document;
  const key = `users/${user.id}/${doc.id}/${doc.latestVersion.id}.pdf`;
  return { agent, userId: user.id as string, docId: doc.id as string, key };
}

const onDisk = (key: string) => existsSync(path.join(ctx.storageDir, key));
const pending = async () =>
  (await ctx.db.select().from(pendingFileDeletions)).map((r) => r.storageKey);

describe('removing stored files', () => {
  it('a normal delete removes the file and leaves nothing scheduled', async () => {
    const { agent, docId, key } = await uploadPdf('plain@example.com');
    expect(onDisk(key)).toBe(true);
    await agent.delete(`/documents/${docId}`).expect(204);
    expect(onDisk(key)).toBe(false);
    expect(await pending()).toEqual([]);
  });

  it('a file that fails to delete stays scheduled until the sweep removes it', async () => {
    const { userId, docId, key } = await uploadPdf('flaky@example.com');
    const storage = new FlakyStorage(ctx.storageDir);
    const deps = { db: ctx.db, storage, queue: { enqueue: async () => undefined } };

    // The delete itself succeeds for the user: the rows are gone, the file is still there.
    await removeDocument(deps, userId, docId);
    expect(onDisk(key)).toBe(true);
    expect(await pending()).toEqual([key]);

    // Still broken: kept, with the attempt counted.
    expect(await sweepScheduledFiles(ctx.db, storage)).toBe(1);
    const [row] = await ctx.db.select().from(pendingFileDeletions);
    expect(row!.attempts).toBe(2);

    storage.broken = false;
    expect(await sweepScheduledFiles(ctx.db, storage)).toBe(0);
    expect(onDisk(key)).toBe(false);
    expect(await pending()).toEqual([]);
  });

  it('a crash between the commit and the file removal is finished by the sweep', async () => {
    const { userId, docId, key } = await uploadPdf('crash@example.com');
    // The transaction commits, then the process "dies" before removing any file.
    await deleteDocument(ctx.db, userId, docId);
    expect(onDisk(key)).toBe(true);
    expect(await pending()).toEqual([key]);

    await sweepScheduledFiles(ctx.db, new LocalDiskStorage(ctx.storageDir));
    expect(onDisk(key)).toBe(false);
    expect(await pending()).toEqual([]);
  });

  it('a delete that fails to find the document schedules nothing', async () => {
    const { userId } = await uploadPdf('owner@example.com');
    const other = await uploadPdf('other@example.com');
    expect(await deleteDocument(ctx.db, userId, other.docId)).toBeNull();
    expect(await pending()).toEqual([]);
    expect(onDisk(other.key)).toBe(true);
  });

  it('removeFileNow schedules the file when storage refuses', async () => {
    const storage = new FlakyStorage(ctx.storageDir);
    await removeFileNow(ctx.db, storage, 'users/x/y/z.pdf');
    expect(await pending()).toEqual(['users/x/y/z.pdf']);
    storage.broken = false;
    await sweepScheduledFiles(ctx.db, storage);
    expect(await pending()).toEqual([]);
  });
});
