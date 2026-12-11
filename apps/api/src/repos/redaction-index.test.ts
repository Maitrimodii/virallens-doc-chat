import { describe, expect, it } from 'vitest';
import { useTestApp } from '../test/harness.js';

const ctx = useTestApp();

describe('document delete redaction', () => {
  it('finds the answers citing a document through an index, not a table scan', async () => {
    const client = await ctx.pool.connect();
    try {
      await client.query('BEGIN');
      // Tiny test tables always favour a scan; forbid it to see whether an index can serve
      // the query at all (the same shape as deleteDocument's redaction UPDATE).
      await client.query('SET LOCAL enable_seqscan = off');
      const { rows } = await client.query(
        `EXPLAIN UPDATE messages SET reason = 'source_deleted'
         WHERE user_id = $1 AND citations @> $2::jsonb`,
        [
          '00000000-0000-0000-0000-000000000001',
          JSON.stringify([{ documentId: '00000000-0000-0000-0000-000000000002' }]),
        ],
      );
      const plan = rows.map((r: { 'QUERY PLAN': string }) => r['QUERY PLAN']).join('\n');
      expect(plan).toContain('messages_citations_idx');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
