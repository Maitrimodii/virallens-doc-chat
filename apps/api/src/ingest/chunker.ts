import type { Block } from './blocks.js';

/**
 * Structure-aware chunking.
 * - A chunk never spans two sections (a heading always starts a new chunk).
 * - Tables are chunked separately, split only between rows, with the header row
 *   repeated in every table chunk so each chunk stands on its own.
 * - Text chunks overlap by a sentence or two so facts at a boundary survive.
 * - Each chunk records its page range and section path for citations.
 */

export interface Chunk {
  ord: number;
  /** Shown to the model and in citations. */
  content: string;
  /** What gets embedded: content plus document title and section, for context. */
  embedText: string;
  kind: 'text' | 'table';
  pageStart: number | null;
  pageEnd: number | null;
  sectionPath: string | null;
  tokenCount: number;
}

export interface ChunkOptions {
  title: string;
  targetTokens?: number;
  maxTokens?: number;
  overlapTokens?: number;
}

/** ~4 characters per token for English; good enough for sizing chunks. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

interface Piece {
  text: string;
  page: number | null;
  pageEnd: number | null;
}

export function chunkBlocks(blocks: Block[], opts: ChunkOptions): Chunk[] {
  const target = opts.targetTokens ?? 400;
  const max = opts.maxTokens ?? 700;
  const overlap = opts.overlapTokens ?? 50;
  const chunks: Omit<Chunk, 'ord' | 'embedText'>[] = [];
  const headings: string[] = [];
  let buffer: Piece[] = [];
  let bufferTokens = 0;
  /** Number of leading pieces in `buffer` that are overlap carried from the previous chunk. */
  let carried = 0;

  const section = () => (headings.length ? headings.filter(Boolean).join(' › ') : null);

  const emitText = (pieces: Piece[]) => {
    const content = pieces.map((p) => p.text).join('\n\n');
    const pages = pieces.flatMap((p) => [p.page, p.pageEnd]).filter((n): n is number => n != null);
    chunks.push({
      content,
      kind: 'text',
      pageStart: pages.length ? Math.min(...pages) : null,
      pageEnd: pages.length ? Math.max(...pages) : null,
      sectionPath: section(),
      tokenCount: estimateTokens(content),
    });
  };

  /** Emits the buffer; when `keepOverlap`, seeds the next buffer with its last sentences. */
  const flush = (keepOverlap: boolean) => {
    if (buffer.length > carried) emitText(buffer);
    const tail =
      keepOverlap && buffer.length > carried
        ? overlapTail(buffer[buffer.length - 1]!, overlap)
        : null;
    buffer = tail ? [tail] : [];
    bufferTokens = tail ? estimateTokens(tail.text) : 0;
    carried = tail ? 1 : 0;
  };

  const addText = (piece: Piece) => {
    const tokens = estimateTokens(piece.text);
    if (bufferTokens + tokens > target && buffer.length > carried) flush(true);
    buffer.push(piece);
    bufferTokens += tokens;
  };

  for (const block of blocks) {
    if (block.type === 'heading') {
      flush(false);
      headings.length = Math.min(headings.length, block.level - 1);
      while (headings.length < block.level - 1) headings.push('');
      headings.push(block.text);
      continue;
    }
    if (block.type === 'paragraph') {
      const pageEnd = block.pageEnd ?? block.page;
      for (const part of splitLong(block.text, max))
        addText({ text: part, page: block.page, pageEnd });
      continue;
    }
    // table
    flush(false);
    for (const content of tableChunks(block.header, block.rows, target)) {
      chunks.push({
        content,
        kind: 'table',
        pageStart: block.page,
        pageEnd: block.pageEnd ?? block.page,
        sectionPath: section(),
        tokenCount: estimateTokens(content),
      });
    }
  }
  flush(false);

  return chunks.map((c, ord) => ({
    ...c,
    ord,
    embedText: [opts.title, c.sectionPath].filter(Boolean).join(' › ') + '\n\n' + c.content,
  }));
}

const SENTENCE = /(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'(])/u;

function overlapTail(piece: Piece, overlapTokens: number): Piece | null {
  if (overlapTokens <= 0) return null;
  const sentences = piece.text.split(SENTENCE);
  const picked: string[] = [];
  let tokens = 0;
  for (let i = sentences.length - 1; i >= 0; i--) {
    const t = estimateTokens(sentences[i]!);
    if (tokens + t > overlapTokens) break;
    picked.unshift(sentences[i]!);
    tokens += t;
  }
  // Don't "overlap" by repeating the whole paragraph.
  if (picked.length === 0 || picked.length === sentences.length) return null;
  return {
    text: picked.join(' '),
    page: piece.pageEnd ?? piece.page,
    pageEnd: piece.pageEnd ?? piece.page,
  };
}

/** Splits an over-long paragraph at sentence boundaries (or words, for run-on text). */
function splitLong(text: string, maxTokens: number): string[] {
  if (estimateTokens(text) <= maxTokens) return [text];
  const parts: string[] = [];
  let current = '';
  const units = text
    .split(SENTENCE)
    .flatMap((s) => (estimateTokens(s) > maxTokens ? wordSlices(s, maxTokens) : [s]));
  for (const unit of units) {
    if (current && estimateTokens(current) + estimateTokens(unit) > maxTokens) {
      parts.push(current);
      current = unit;
    } else {
      current = current ? `${current} ${unit}` : unit;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function wordSlices(text: string, maxTokens: number): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let current: string[] = [];
  for (const w of words) {
    if (current.length && estimateTokens([...current, w].join(' ')) > maxTokens) {
      out.push(current.join(' '));
      current = [];
    }
    current.push(w);
  }
  if (current.length) out.push(current.join(' '));
  return out;
}

const escapeCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function tableChunks(header: string[], rows: string[][], targetTokens: number): string[] {
  const width = Math.max(header.length, ...rows.map((r) => r.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => escapeCell(cells[i] ?? '')).join(' | ')} |`;
  const head = `${line(header)}\n| ${Array(width).fill('---').join(' | ')} |`;
  if (rows.length === 0) return [head];

  const out: string[] = [];
  let current: string[] = [];
  for (const row of rows) {
    const rowLine = line(row);
    const size = estimateTokens([head, ...current, rowLine].join('\n'));
    if (current.length && size > targetTokens) {
      out.push([head, ...current].join('\n'));
      current = [];
    }
    current.push(rowLine);
  }
  out.push([head, ...current].join('\n'));
  return out;
}
