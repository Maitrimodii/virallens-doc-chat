import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { logger } from '../logger.js';

/**
 * Counts current versions (all users) whose vectors came from a different embedding model than
 * the one configured. Vector search skips them (see retrieve.ts), so after a model change they
 * are found by keyword only until re-uploaded. Logged at startup so the change can't go unnoticed.
 */
export async function checkEmbeddingModel(db: Database, model: string): Promise<number> {
  const res = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n
    FROM documents d JOIN document_versions v ON v.id = d.current_version_id
    WHERE v.embedding_model IS DISTINCT FROM ${model}`);
  const n = res.rows[0]?.n ?? 0;
  if (n > 0) {
    logger.error(
      { documents: n, configuredModel: model },
      'documents were embedded with a different embedding model: vector search skips them (keyword search still works). Re-upload them, or set GEMINI_EMBED_MODEL back.',
    );
  }
  return n;
}
