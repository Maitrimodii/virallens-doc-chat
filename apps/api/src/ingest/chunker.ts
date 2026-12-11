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

/**
 * Scripts written without spaces, where a token is about one character, not four: counting
 * them at 4 characters per token under-counted Chinese or Japanese text about fourfold,
 * making chunks too big for the embedding model and overrunning the per-minute budget.
 */
const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu;

/** ~4 characters per token for English, ~1 per character for CJK; good enough for sizing. */
export function estimateTokens(text: string): number {
  const wide = text.match(WIDE)?.length ?? 0;
  return Math.ceil((text.length - wide) / 4) + wide;
}

/** Most an embedded text may hold: gemini-embedding-001 accepts 2,048 tokens, less a margin. */
export const MAX_EMBED_TOKENS = 1600;

/** The longest prefix of `text` estimated at no more than `maxTokens`. */
function prefixWithin(text: string, maxTokens: number): string {
  let tokens = 0;
  let i = 0;
  for (const ch of text) {
    tokens += WIDE.test(ch) ? 1 : 0.25;
    WIDE.lastIndex = 0;
    if (tokens > maxTokens) break;
    i += ch.length;
  }
  return text.slice(0, i);
}

/** Cuts text with no usable break (a base64 blob, CJK without punctuation) into slices. */
function hardSlices(text: string, maxTokens: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest) {
    const part = prefixWithin(rest, maxTokens) || rest.slice(0, 1);
    out.push(part);
    rest = rest.slice(part.length);
  }
  return out;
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
      pageStart: pages.length ? pages.reduce((a, b) => Math.min(a, b)) : null,
      pageEnd: pages.length ? pages.reduce((a, b) => Math.max(a, b)) : null,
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
    for (const content of tableChunks(block.header, block.rows, target, max)) {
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
    // Capped, so a long title or heading can't push it past the embedding model's limit.
    embedText: prefixWithin(
      [opts.title, c.sectionPath].filter(Boolean).join(' › ') + '\n\n' + c.content,
      MAX_EMBED_TOKENS,
    ),
  }));
}

/** A sentence end: Western punctuation before a capital, or CJK full-width punctuation. */
const SENTENCE = /(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'(])|(?<=[。！？])\s*/u;

function overlapTail(piece: Piece, overlapTokens: number): Piece | null {
  if (overlapTokens <= 0) return null;
  const sentences = piece.text.split(SENTENCE).filter(Boolean);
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
    .filter(Boolean)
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
  const words = text
    .split(/\s+/)
    .flatMap((w) => (estimateTokens(w) > maxTokens ? hardSlices(w, maxTokens) : [w]));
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

function tableChunks(
  header: string[],
  rows: string[][],
  targetTokens: number,
  maxTokens: number,
): string[] {
  const width = rows.reduce((w, r) => Math.max(w, r.length), header.length);
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => escapeCell(cells[i] ?? '')).join(' | ')} |`;
  let head = `${line(header)}\n| ${Array(width).fill('---').join(' | ')} |`;
  // A huge header can't be repeated in every chunk: keep only what fits in a quarter.
  if (estimateTokens(head) > maxTokens / 4) head = prefixWithin(head, maxTokens / 4);
  if (rows.length === 0) return [head];
  const room = maxTokens - estimateTokens(head);

  const out: string[] = [];
  let current: string[] = [];
  const emit = () => {
    if (current.length) out.push([head, ...current].join('\n'));
    current = [];
  };
  for (const row of rows) {
    const rowLine = line(row);
    // A single row too big for a chunk is split like a long paragraph, each part under the header.
    if (estimateTokens(rowLine) > room) {
      emit();
      for (const part of splitLong(rowLine, room)) out.push(`${head}\n${part}`);
      continue;
    }
    const size = estimateTokens([head, ...current, rowLine].join('\n'));
    if (current.length && size > targetTokens) emit();
    current.push(rowLine);
  }
  emit();
  return out;
}
