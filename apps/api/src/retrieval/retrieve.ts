import { sql, type SQL } from 'drizzle-orm';
import type { Database } from '../db/client.js';

/**
 * THE ONLY place chunks are searched (CLAUDE.md invariant 2). Every query here is
 * restricted to:
 *   - the requesting user's chunks (c.user_id AND d.user_id), and
 *   - each document's CURRENT version (c.version_id = d.current_version_id),
 * so other users' data and superseded versions can never reach the model.
 *
 * Hybrid search: vector similarity finds paraphrases; full-text search finds exact
 * terms, names and numbers (common in tables). Results are merged with reciprocal rank
 * fusion. A candidate must clear the similarity floor, OR match keywords and clear the
 * (lower) keyword floor: a shared common word alone ("policy", "days") isn't relevance.
 * Without a query embedding (the embedder is down), only keyword search runs, unfloored.
 *
 * Vectors are only compared within one embedding model: a version embedded by another
 * model (document_versions.embedding_model) is found by keyword only.
 */

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  versionId: string;
  versionNo: number;
  title: string;
  content: string;
  kind: 'text' | 'table';
  pageStart: number | null;
  pageEnd: number | null;
  sectionPath: string | null;
  similarity: number | null;
  keywordMatch: boolean;
  score: number;
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  /** How many of the user's documents (in scope) are searchable at all. */
  searchableDocuments: number;
  bestSimilarity: number | null;
}

export interface RetrieveInput {
  userId: string;
  queryText: string;
  /** Null when the query couldn't be embedded: keyword search only. */
  queryEmbedding: number[] | null;
  /** The model that made queryEmbedding; only chunks embedded by the same model are compared. */
  embeddingModel: string;
  /** Restrict to these documents; undefined = all of the user's documents. */
  documentIds?: string[];
  topK: number;
  minSimilarity: number;
  /**
   * Floor for chunks found only by keyword, checked when their similarity is known. Default 0:
   * any keyword match qualifies.
   */
  keywordMinSimilarity?: number;
  candidates?: number;
}

const RRF_K = 60;

export async function retrieve(db: Database, input: RetrieveInput): Promise<RetrievalResult> {
  const limit = input.candidates ?? 30;
  const vector = input.queryEmbedding ? `[${input.queryEmbedding.join(',')}]` : null;
  const scope: SQL = input.documentIds
    ? sql`AND d.id = ANY(${`{${input.documentIds.join(',')}}`}::uuid[])`
    : sql``;
  const owned = sql`c.user_id = ${input.userId} AND d.user_id = ${input.userId} ${scope}`;
  const keywordFloor = input.keywordMinSimilarity ?? 0;
  // Similarity only where it means something: the chunk was embedded by the query's model.
  const simExpr = vector
    ? sql`CASE WHEN v.embedding_model = ${input.embeddingModel} AND c.embedding IS NOT NULL
            THEN 1 - (c.embedding <=> ${vector}::vector) END`
    : sql`NULL::float8`;

  return db.transaction(async (tx) => {
    // Filtered HNSW search: keep scanning until enough rows pass the user/version filter.
    await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
    await tx.execute(sql`SET LOCAL hnsw.ef_search = 100`);

    const counted = await tx.execute<{ n: string }>(sql`
      SELECT count(*) AS n FROM documents d
      WHERE d.user_id = ${input.userId} AND d.current_version_id IS NOT NULL ${scope}`);
    const searchableDocuments = Number(counted.rows[0]?.n ?? 0);
    if (searchableDocuments === 0) return { chunks: [], searchableDocuments, bestSimilarity: null };

    const byVector = vector
      ? await tx.execute<{ id: string; sim: number }>(sql`
          WITH v AS MATERIALIZED (
            SELECT c.id, c.embedding <=> ${vector}::vector AS dist
            FROM chunks c
            JOIN documents d ON d.current_version_id = c.version_id
            JOIN document_versions v ON v.id = c.version_id
            WHERE ${owned} AND c.embedding IS NOT NULL
              AND v.embedding_model = ${input.embeddingModel}
            ORDER BY c.embedding <=> ${vector}::vector
            LIMIT ${limit}
          )
          SELECT id, 1 - dist AS sim FROM v ORDER BY dist`)
      : { rows: [] as { id: string; sim: number }[] };

    // Any-term match (OR), ranked by cover density; stopwords are dropped by plainto_tsquery.
    const byKeyword = await tx.execute<{ id: string; sim: number | null }>(sql`
      WITH query AS (
        SELECT replace(plainto_tsquery('english', ${input.queryText})::text, '&', '|')::tsquery AS q
      )
      SELECT c.id, ${simExpr} AS sim
      FROM query, chunks c
      JOIN documents d ON d.current_version_id = c.version_id
      JOIN document_versions v ON v.id = c.version_id
      WHERE ${owned} AND numnode(query.q) > 0 AND c.tsv @@ query.q
      ORDER BY ts_rank_cd(c.tsv, query.q) DESC
      LIMIT ${limit}`);

    const similarity = new Map<string, number>();
    for (const r of [...byKeyword.rows, ...byVector.rows])
      if (r.sim !== null) similarity.set(r.id, Number(r.sim));
    const keyword = new Set(byKeyword.rows.map((r) => r.id));
    const scores = new Map<string, number>();
    byVector.rows.forEach((r, rank) => {
      if (Number(r.sim) >= input.minSimilarity)
        scores.set(r.id, (scores.get(r.id) ?? 0) + 1 / (RRF_K + rank + 1));
    });
    byKeyword.rows.forEach((r, rank) => {
      // Unknown similarity (no query vector, or another model's vectors): the keyword decides.
      const sim = similarity.get(r.id);
      if (sim === undefined || sim >= keywordFloor)
        scores.set(r.id, (scores.get(r.id) ?? 0) + 1 / (RRF_K + rank + 1));
    });

    const top = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, input.topK);
    const bestSimilarity = byVector.rows.length ? Number(byVector.rows[0]!.sim) : null;
    if (top.length === 0) return { chunks: [], searchableDocuments, bestSimilarity };

    const ids = `{${top.map(([id]) => id).join(',')}}`;
    const details = await tx.execute<{
      id: string;
      document_id: string;
      version_id: string;
      version_no: number;
      title: string;
      content: string;
      kind: 'text' | 'table';
      page_start: number | null;
      page_end: number | null;
      section_path: string | null;
    }>(sql`
      SELECT c.id, c.document_id, c.version_id, v.version_no, d.title, c.content, c.kind,
             c.page_start, c.page_end, c.section_path
      FROM chunks c
      JOIN documents d ON d.current_version_id = c.version_id
      JOIN document_versions v ON v.id = c.version_id
      WHERE ${owned} AND c.id = ANY(${ids}::uuid[])`);
    const byId = new Map(details.rows.map((r) => [r.id, r]));

    const chunks = top.flatMap(([id, score]) => {
      const r = byId.get(id);
      if (!r) return [];
      return [
        {
          chunkId: r.id,
          documentId: r.document_id,
          versionId: r.version_id,
          versionNo: r.version_no,
          title: r.title,
          content: r.content,
          kind: r.kind,
          pageStart: r.page_start,
          pageEnd: r.page_end,
          sectionPath: r.section_path,
          similarity: similarity.get(id) ?? null,
          keywordMatch: keyword.has(id),
          score,
        },
      ];
    });
    return { chunks, searchableDocuments, bestSimilarity };
  });
}
