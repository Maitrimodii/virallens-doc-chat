import { readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { chunks, conversations, documentVersions, documents, messages } from '../db/schema.js';
import { SOURCE_DELETED_ANSWER } from '@virallens/shared';
import { makeDocx, makePdf } from '../test/fixtures.js';
import { TEST_MAX_UPLOAD_BYTES, signUp, useTestApp } from '../test/harness.js';

const ctx = useTestApp();

function storedFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(path.relative(ctx.storageDir, full));
    }
  };
  walk(ctx.storageDir);
  return out;
}

function upload(
  agent: Awaited<ReturnType<typeof signUp>>['agent'],
  file: Buffer,
  name: string,
  title?: string,
) {
  const req = agent.post('/documents').attach('file', file, name);
  if (title) req.field('title', title);
  return req;
}

describe('uploading documents', () => {
  it('accepts a PDF, stores it privately, and queues it for ingestion', async () => {
    const { agent, user } = await signUp(ctx.app, 'up@example.com');
    const res = await upload(agent, makePdf('Hello'), 'Lease Agreement_2024.pdf').expect(202);

    const doc = res.body.document;
    expect(doc.title).toBe('Lease Agreement 2024');
    expect(doc.currentVersion).toBeNull(); // nothing is answerable until ingestion finishes
    expect(doc.latestVersion).toMatchObject({
      versionNo: 1,
      format: 'pdf',
      status: 'queued',
      isCurrent: false,
    });
    expect(ctx.enqueued).toEqual([doc.latestVersion.id]);
    expect(storedFiles()).toEqual([`users/${user.id}/${doc.id}/${doc.latestVersion.id}.pdf`]);
  });

  it('accepts DOCX, TXT and Markdown', async () => {
    const { agent } = await signUp(ctx.app, 'formats@example.com');
    await upload(agent, await makeDocx(['Hello']), 'a.docx').expect(202);
    await upload(agent, Buffer.from('plain text'), 'b.txt').expect(202);
    await upload(agent, Buffer.from('# Heading\n\nBody — with unicode ✓'), 'c.md').expect(202);
    const list = (await agent.get('/documents').expect(200)).body.documents;
    expect(
      list.map((d: { latestVersion: { format: string } }) => d.latestVersion.format).sort(),
    ).toEqual(['docx', 'md', 'txt']);
  });

  it('uses a custom title when given and keeps non-ASCII filenames intact', async () => {
    const { agent } = await signUp(ctx.app, 'title@example.com');
    const res = await upload(agent, makePdf('x'), 'Résumé – 2024.pdf', 'My CV').expect(202);
    expect(res.body.document.title).toBe('My CV');
    expect(res.body.document.latestVersion.filename).toBe('Résumé – 2024.pdf');
  });

  it.each([
    ['a text file renamed to .pdf', Buffer.from('not really a pdf'), 'fake.pdf', 415],
    ['a PDF renamed to .docx', makePdf('x'), 'fake.docx', 415],
    ['binary data named .txt', Buffer.from([0x00, 0x01, 0x02, 0xff, 0x00]), 'bin.txt', 415],
    ['a PDF named .txt', makePdf('x'), 'sneaky.txt', 415],
    ['an unsupported extension', Buffer.from('MZ executable'), 'tool.exe', 415],
    ['an image', Buffer.from('\x89PNG\r\n\x1a\n'), 'pic.png', 415],
    ['an empty file', Buffer.alloc(0), 'empty.txt', 400],
    ['a file over the size limit', Buffer.alloc(TEST_MAX_UPLOAD_BYTES + 1, 'a'), 'big.txt', 413],
  ])('rejects %s', async (_label, file, name, status) => {
    const { agent } = await signUp(ctx.app, 'reject@example.com');
    const res = await upload(agent, file, name);
    expect(res.status).toBe(status);
    expect(typeof res.body.error).toBe('string');
    expect(storedFiles()).toEqual([]);
    expect(await ctx.db.select().from(documents)).toHaveLength(0);
    expect(ctx.enqueued).toEqual([]);
  });

  it('deletes the temp upload when the request is rejected before the file is used', async () => {
    const tmp = path.join(os.tmpdir(), 'doc-chat-uploads');
    const before = readdirSync(tmp).length;
    const { agent } = await signUp(ctx.app, 'tmp@example.com');
    // A title that's too long, and a malformed document id, both fail after multer has
    // written the file but before the handler reaches the code that deletes it.
    await upload(agent, makePdf('x'), 'a.pdf', 'x'.repeat(5000)).expect(400);
    await agent
      .post('/documents/not-a-uuid/versions')
      .attach('file', makePdf('x'), 'a.pdf')
      .expect(404);
    await new Promise((r) => setTimeout(r, 50)); // deletion runs as the response closes
    expect(readdirSync(tmp)).toHaveLength(before);
  });

  it('rejects a request with no file', async () => {
    const { agent } = await signUp(ctx.app, 'nofile@example.com');
    await agent.post('/documents').field('title', 'x').expect(400);
  });

  it('requires sign-in before accepting any bytes', async () => {
    const { default: request } = await import('supertest');
    await request(ctx.app).post('/documents').attach('file', makePdf('x'), 'a.pdf').expect(401);
    expect(storedFiles()).toEqual([]);
  });
});

describe('versions', () => {
  it('adds version 2 without changing the current version until ingestion finishes', async () => {
    const { agent } = await signUp(ctx.app, 'ver@example.com');
    const v1 = (await upload(agent, makePdf('Rent is 1000'), 'lease.pdf').expect(202)).body
      .document;

    const res = await agent
      .post(`/documents/${v1.id}/versions`)
      .attach('file', makePdf('Rent is 1200'), 'lease-v2.pdf');
    expect(res.status).toBe(202);
    const doc = res.body.document;
    expect(doc.versionCount).toBe(2);
    expect(doc.latestVersion).toMatchObject({ versionNo: 2, status: 'queued', isCurrent: false });
    expect(doc.currentVersion).toBeNull();
    expect(doc.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1]);
    expect(ctx.enqueued).toHaveLength(2);
    expect(storedFiles()).toHaveLength(2); // the old version's file is kept
  });

  it('may change format between versions', async () => {
    const { agent } = await signUp(ctx.app, 'fmt@example.com');
    const doc = (await upload(agent, makePdf('a'), 'policy.pdf').expect(202)).body.document;
    const res = await agent
      .post(`/documents/${doc.id}/versions`)
      .attach('file', await makeDocx(['b']), 'policy.docx')
      .expect(202);
    expect(res.body.document.latestVersion.format).toBe('docx');
  });

  it('refuses an upload identical to the latest version, and leaves no orphan file', async () => {
    const { agent } = await signUp(ctx.app, 'dup@example.com');
    const file = makePdf('same bytes');
    const doc = (await upload(agent, file, 'a.pdf').expect(202)).body.document;
    const res = await agent.post(`/documents/${doc.id}/versions`).attach('file', file, 'a.pdf');
    expect(res.status).toBe(409);
    expect(storedFiles()).toHaveLength(1);
    expect(await ctx.db.select().from(documentVersions)).toHaveLength(1);
  });

  it('gives concurrent uploads distinct version numbers', async () => {
    const { agent } = await signUp(ctx.app, 'race@example.com');
    const doc = (await upload(agent, makePdf('v1'), 'a.pdf').expect(202)).body.document;
    const results = await Promise.all(
      [2, 3, 4].map((n) =>
        agent.post(`/documents/${doc.id}/versions`).attach('file', makePdf(`v${n}`), 'a.pdf'),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([202, 202, 202]);
    const nos = (await ctx.db.select().from(documentVersions)).map((v) => v.versionNo).sort();
    expect(nos).toEqual([1, 2, 3, 4]);
  });
});

describe('downloading files', () => {
  it('serves the exact bytes with safe headers', async () => {
    const { agent } = await signUp(ctx.app, 'dl@example.com');
    const pdf = makePdf('download me');
    const doc = (await upload(agent, pdf, 'report.pdf').expect(202)).body.document;
    const res = await agent.get(`/versions/${doc.latestVersion.id}/file`).buffer(true).expect(200);
    expect(Buffer.compare(res.body as Buffer, pdf)).toBe(0);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-security-policy']).toMatch(/sandbox/);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.headers['content-disposition']).toMatch(/^inline; filename\*=UTF-8''report\.pdf$/);
  });

  it('serves Markdown as inert plain text', async () => {
    const { agent } = await signUp(ctx.app, 'md@example.com');
    const doc = (await upload(agent, Buffer.from('<script>alert(1)</script>'), 'x.md').expect(202))
      .body.document;
    const res = await agent.get(`/versions/${doc.latestVersion.id}/file`).expect(200);
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
  });
});

describe('deleting documents', () => {
  it('removes every version, chunk and file, and scrubs quoted snippets from past chats', async () => {
    const { agent, user } = await signUp(ctx.app, 'del@example.com');
    const keep = (await upload(agent, makePdf('keep me'), 'keep.pdf').expect(202)).body.document;
    const doc = (await upload(agent, makePdf('v1'), 'gone.pdf').expect(202)).body.document;
    await agent
      .post(`/documents/${doc.id}/versions`)
      .attach('file', makePdf('v2'), 'gone.pdf')
      .expect(202);
    const [v1] = await ctx.db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.documentId, doc.id));

    await ctx.db.insert(chunks).values({
      versionId: v1!.id,
      documentId: doc.id,
      userId: user.id,
      ord: 0,
      content: 'secret clause',
      tokenCount: 2,
    });
    const [conv] = await ctx.db
      .insert(conversations)
      .values({ userId: user.id, documentScope: [doc.id, keep.id] })
      .returning();
    const cite = (documentId: string, snippet: string, n: number) => ({
      n,
      chunkId: null,
      documentId,
      versionId: v1!.id,
      versionNo: 1,
      title: 't',
      page: 1,
      section: null,
      snippet,
      quotes: [snippet],
    });
    await ctx.db.insert(messages).values({
      conversationId: conv!.id,
      userId: user.id,
      role: 'assistant',
      content: 'answer [1][2]',
      citations: [cite(doc.id, 'secret clause', 1), cite(keep.id, 'kept snippet', 2)],
    });
    await ctx.db.insert(messages).values({
      conversationId: conv!.id,
      userId: user.id,
      role: 'assistant',
      content: 'unrelated answer [1]',
      citations: [cite(keep.id, 'kept snippet', 1)],
    });
    expect(storedFiles()).toHaveLength(3);

    await agent.delete(`/documents/${doc.id}`).expect(204);

    expect(await ctx.db.select().from(documents).where(eq(documents.id, doc.id))).toHaveLength(0);
    expect(
      await ctx.db.select().from(documentVersions).where(eq(documentVersions.documentId, doc.id)),
    ).toHaveLength(0);
    expect(await ctx.db.select().from(chunks)).toHaveLength(0);
    expect(storedFiles()).toEqual([`users/${user.id}/${keep.id}/${keep.latestVersion.id}.pdf`]);

    // The answer was derived from the deleted document, so it goes too.
    const [msg, other] = await ctx.db.select().from(messages).orderBy(messages.content);
    expect(other).toMatchObject({ content: 'unrelated answer [1]', reason: null });
    expect(other!.citations[0]).toMatchObject({
      snippet: 'kept snippet',
      quotes: ['kept snippet'],
    });
    expect(msg).toMatchObject({
      content: SOURCE_DELETED_ANSWER,
      reason: 'source_deleted',
      citations: [],
    });

    const [c] = await ctx.db.select().from(conversations);
    expect(c!.documentScope).toEqual([keep.id]);

    await agent.get(`/documents/${doc.id}`).expect(404);
    await agent.get(`/versions/${v1!.id}/file`).expect(404);
    await agent.delete(`/documents/${doc.id}`).expect(404);
  });

  it('leaves nothing behind in the database for that document', async () => {
    const { agent } = await signUp(ctx.app, 'del2@example.com');
    const doc = (await upload(agent, makePdf('x'), 'x.pdf').expect(202)).body.document;
    await agent.delete(`/documents/${doc.id}`).expect(204);
    const leftovers = await ctx.db.execute(sql`
      SELECT (SELECT count(*) FROM document_versions WHERE document_id = ${doc.id})
           + (SELECT count(*) FROM chunks WHERE document_id = ${doc.id}) AS n`);
    expect(Number(leftovers.rows[0]!.n)).toBe(0);
  });
});
