import { describe, expect, it } from 'vitest';
import { FakeChatModel, FakeEmbedder } from '../ai/fake.js';
import { IngestWorker } from '../ingest/worker.js';
import { LocalDiskStorage } from '../storage/local.js';
import { signUp, useTestApp } from '../test/harness.js';
import { retrieve } from './retrieve.js';

const ctx = useTestApp();
const embedder = new FakeEmbedder();

async function seed(email: string, text: string) {
  const { agent, user } = await signUp(ctx.app, email);
  await agent.post('/documents').attach('file', Buffer.from(text), 'policy.md').expect(202);
  const worker = new IngestWorker({
    db: ctx.db,
    storage: new LocalDiskStorage(ctx.storageDir),
    embedder,
    llm: new FakeChatModel(),
  });
  while (await worker.runOnce()) {
    /* drain */
  }
  return user.id;
}

const POLICY = `# Policy\n\n## Codes\n\nInvoice INV-2024-0042 covers the annual maintenance contract.\n\n## Travel\n\nEconomy class is required for flights under six hours.`;

describe('retrieve', () => {
  it('finds exact terms by keyword even when vector similarity is below the floor', async () => {
    const userId = await seed('kw@example.com', POLICY);
    const q = 'maintenance contract invoice';
    const res = await retrieve(ctx.db, {
      userId,
      queryText: q,
      queryEmbedding: embedder.vector(q),
      topK: 5,
      minSimilarity: 0.99,
    });
    expect(res.chunks).toHaveLength(1);
    expect(res.chunks[0]).toMatchObject({ keywordMatch: true, sectionPath: 'Policy › Codes' });
    expect(res.chunks[0]!.content).toContain('INV-2024-0042');
  });

  it('returns nothing when neither vectors nor keywords match', async () => {
    const userId = await seed('none@example.com', POLICY);
    const q = 'quantum gluon';
    const res = await retrieve(ctx.db, {
      userId,
      queryText: q,
      queryEmbedding: embedder.vector(q),
      topK: 5,
      minSimilarity: 0.5,
    });
    expect(res.chunks).toEqual([]);
    expect(res.searchableDocuments).toBe(1);
    expect(res.bestSimilarity).not.toBeNull();
  });

  it('without a query embedding, searches by keyword only and stays within the user', async () => {
    const userId = await seed('kwonly@example.com', POLICY);
    await seed('kwonly-other@example.com', POLICY.replace('INV-2024-0042', 'INV-9999-0001'));
    const res = await retrieve(ctx.db, {
      userId,
      queryText: 'maintenance contract invoice',
      queryEmbedding: null,
      topK: 5,
      minSimilarity: 0,
    });
    expect(res.chunks).toHaveLength(1);
    expect(res.chunks[0]).toMatchObject({ keywordMatch: true, similarity: null });
    expect(res.chunks[0]!.content).toContain('INV-2024-0042');
    expect(res.bestSimilarity).toBeNull();
  });

  it('copes with a stopword-only question', async () => {
    const userId = await seed('stop@example.com', POLICY);
    const q = 'what is the';
    const res = await retrieve(ctx.db, {
      userId,
      queryText: q,
      queryEmbedding: embedder.vector(q),
      topK: 5,
      minSimilarity: 0.99,
    });
    expect(res.chunks).toEqual([]);
  });

  it('reports similarity on a 0..1 cosine scale and ranks the matching chunk first', async () => {
    const userId = await seed('rank@example.com', POLICY);
    const q = 'economy class flights';
    const res = await retrieve(ctx.db, {
      userId,
      queryText: q,
      queryEmbedding: embedder.vector(q),
      topK: 5,
      minSimilarity: 0.1,
    });
    expect(res.chunks[0]!.sectionPath).toBe('Policy › Travel');
    expect(res.chunks[0]!.similarity).toBeGreaterThan(0.1);
    expect(res.chunks[0]!.similarity).toBeLessThanOrEqual(1);
  });
});
