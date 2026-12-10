import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { documents } from '../db/schema.js';
import { makePdf } from '../test/fixtures.js';
import { signUp, useTestApp } from '../test/harness.js';

/**
 * "My documents are private. Nobody else should ever see them, or anything taken from them."
 * User B must not be able to learn anything about user A's documents, not even that they exist.
 */
const ctx = useTestApp();

async function twoUsersWithADocument() {
  const a = await signUp(ctx.app, 'alice@example.com');
  const b = await signUp(ctx.app, 'bob@example.com');
  const doc = (
    await a.agent
      .post('/documents')
      .attach('file', makePdf('alice private'), 'alice.pdf')
      .expect(202)
  ).body.document;
  return { a, b, doc, versionId: doc.latestVersion.id as string };
}

describe("one user cannot reach another user's documents", () => {
  it('B does not see A in the document list', async () => {
    const { b } = await twoUsersWithADocument();
    expect((await b.agent.get('/documents').expect(200)).body.documents).toEqual([]);
  });

  it("every route answers 404 for A's ids, exactly as for ids that do not exist", async () => {
    const { b, doc, versionId } = await twoUsersWithADocument();
    const missing = '00000000-0000-4000-8000-000000000000';
    for (const [id, vid] of [
      [doc.id, versionId],
      [missing, missing],
    ]) {
      const results = [
        await b.agent.get(`/documents/${id}`),
        await b.agent.post(`/documents/${id}/versions`).attach('file', makePdf('bob'), 'b.pdf'),
        await b.agent.delete(`/documents/${id}`),
        await b.agent.get(`/versions/${vid}/file`),
      ];
      for (const res of results) {
        expect(res.status).toBe(404);
        expect(JSON.stringify(res.body)).not.toContain('alice');
      }
    }
  });

  it("B's failed attempts leave A's document untouched", async () => {
    const { a, b, doc } = await twoUsersWithADocument();
    await b.agent.delete(`/documents/${doc.id}`).expect(404);
    await b.agent
      .post(`/documents/${doc.id}/versions`)
      .attach('file', makePdf('bob'), 'b.pdf')
      .expect(404);
    const mine = (await a.agent.get(`/documents/${doc.id}`).expect(200)).body.document;
    expect(mine.versionCount).toBe(1);
    expect(await ctx.db.select().from(documents)).toHaveLength(1);
  });

  it('malformed ids are 404, not 500', async () => {
    const { b } = await twoUsersWithADocument();
    for (const path of ['/documents/not-a-uuid', '/versions/1%27%20OR%201=1/file']) {
      expect((await b.agent.get(path)).status).toBe(404);
    }
  });

  it('every document route requires sign-in', async () => {
    const { doc, versionId } = await twoUsersWithADocument();
    const anon = request(ctx.app);
    expect((await anon.get('/documents')).status).toBe(401);
    expect((await anon.get(`/documents/${doc.id}`)).status).toBe(401);
    expect((await anon.delete(`/documents/${doc.id}`)).status).toBe(401);
    expect((await anon.get(`/versions/${versionId}/file`)).status).toBe(401);
  });
});
