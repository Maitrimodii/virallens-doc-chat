import { describe, expect, it } from 'vitest';
import type { Block } from './blocks.js';
import { chunkBlocks, estimateTokens, MAX_EMBED_TOKENS } from './chunker.js';

const sentence = (i: number) =>
  `Clause ${i} says the tenant must do thing number ${i} before the due date.`;
const para = (from: number, n: number) =>
  Array.from({ length: n }, (_, k) => sentence(from + k)).join(' ');

describe('chunkBlocks', () => {
  it('never lets a chunk span two sections, and records the section path', () => {
    const blocks: Block[] = [
      { type: 'heading', level: 1, text: 'Lease', page: 1 },
      { type: 'heading', level: 2, text: 'Rent', page: 1 },
      { type: 'paragraph', text: 'Rent is $1,200 per month.', page: 1 },
      { type: 'heading', level: 2, text: 'Deposit', page: 2 },
      { type: 'paragraph', text: 'The deposit is two months of rent.', page: 2 },
    ];
    const chunks = chunkBlocks(blocks, { title: 'Lease' });
    expect(chunks.map((c) => [c.sectionPath, c.content, c.pageStart])).toEqual([
      ['Lease › Rent', 'Rent is $1,200 per month.', 1],
      ['Lease › Deposit', 'The deposit is two months of rent.', 2],
    ]);
    expect(chunks[1]!.embedText).toBe(
      'Lease › Lease › Deposit\n\nThe deposit is two months of rent.',
    );
    expect(chunks.map((c) => c.ord)).toEqual([0, 1]);
  });

  it('packs paragraphs up to the target size with sentence overlap between chunks', () => {
    const blocks: Block[] = Array.from({ length: 12 }, (_, i) => ({
      type: 'paragraph' as const,
      text: para(i * 3, 3),
      page: i + 1,
    }));
    const chunks = chunkBlocks(blocks, { title: 'T', targetTokens: 120, overlapTokens: 30 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.tokenCount).toBeLessThanOrEqual(120 + 30);
    // Every sentence is in some chunk.
    const all = chunks.map((c) => c.content).join(' ');
    for (let i = 0; i < 36; i++) expect(all).toContain(sentence(i));
    // Consecutive chunks share text (the overlap).
    const lastSentenceOfFirst = chunks[0]!.content.split('. ').pop()!;
    expect(chunks[1]!.content).toContain(lastSentenceOfFirst.replace(/\.$/, ''));
    // Page ranges are tracked.
    expect(chunks[0]!.pageStart).toBe(1);
    expect(chunks[chunks.length - 1]!.pageEnd).toBe(12);
  });

  it('splits a single huge paragraph at sentence boundaries', () => {
    const text = para(0, 200);
    const chunks = chunkBlocks([{ type: 'paragraph', text, page: 1 }], {
      title: 'T',
      maxTokens: 200,
      targetTokens: 200,
    });
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(260);
      expect(c.content.trim().endsWith('.')).toBe(true);
    }
  });

  it('splits tables only between rows and repeats the header in every table chunk', () => {
    const rows = Array.from({ length: 60 }, (_, i) => [`Product ${i}`, `${i * 10}`, `$${i}.00`]);
    const chunks = chunkBlocks(
      [
        { type: 'heading', level: 1, text: 'Price list', page: 3 },
        { type: 'table', header: ['Product', 'Stock', 'Price'], rows, page: 3, pageEnd: 4 },
      ],
      { title: 'Catalogue', targetTokens: 150 },
    );
    expect(chunks.length).toBeGreaterThan(2);
    const seen: string[] = [];
    for (const c of chunks) {
      expect(c.kind).toBe('table');
      expect(c.sectionPath).toBe('Price list');
      const lines = c.content.split('\n');
      expect(lines[0]).toBe('| Product | Stock | Price |');
      expect(lines[1]).toBe('| --- | --- | --- |');
      for (const l of lines.slice(2)) {
        expect(l).toMatch(/^\| Product \d+ \| \d+ \| \$\d+\.00 \|$/); // whole rows only
        seen.push(l);
      }
    }
    expect(seen).toHaveLength(60);
  });

  it('escapes pipes inside table cells', () => {
    const [chunk] = chunkBlocks(
      [{ type: 'table', header: ['A', 'B'], rows: [['x|y', 'z']], page: null }],
      {
        title: 'T',
      },
    );
    expect(chunk!.content).toContain('| x\\|y | z |');
  });

  it('returns no chunks for no content', () => {
    expect(chunkBlocks([], { title: 'T' })).toEqual([]);
    expect(
      chunkBlocks([{ type: 'heading', level: 1, text: 'Only a title', page: 1 }], { title: 'T' }),
    ).toEqual([]);
  });

  it('estimates tokens at roughly four characters each', () => {
    expect(estimateTokens('abcd'.repeat(25))).toBe(25);
  });

  it('counts Chinese and Japanese characters as about a token each', () => {
    expect(estimateTokens('日本語のテキスト')).toBe(8);
    expect(estimateTokens('abcd日本')).toBe(3);
  });

  const para1 = (text: string): Block[] => [{ type: 'paragraph', text, page: null }];
  /** maxTokens (700) plus up to overlapTokens (50) carried from the previous chunk. */
  const LIMIT = 750;
  const maxTokens = (text: string) =>
    chunkBlocks(para1(text), { title: 'T' }).reduce((m, c) => Math.max(m, c.tokenCount), 0);

  it('keeps CJK text with full-width punctuation within the chunk size', () => {
    const text = '契約者は毎月一日までに家賃を支払わなければならない。'.repeat(200);
    expect(maxTokens(text)).toBeLessThanOrEqual(LIMIT);
  });

  it('cuts text with no breaks at all (CJK without punctuation, base64) to size', () => {
    const cjk = '契約者家賃支払'.repeat(1000);
    const blob = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo'.repeat(600);
    for (const text of [cjk, blob]) {
      const chunks = chunkBlocks(para1(text), { title: 'T' });
      expect(chunks.length).toBeGreaterThan(1);
      expect(Math.max(...chunks.map((c) => c.tokenCount))).toBeLessThanOrEqual(LIMIT);
      expect(
        chunks
          .map((c) => c.content)
          .join('')
          .replace(/\s/g, ''),
      ).toBe(text); // nothing lost
    }
  });

  it('splits a table row too big for one chunk, keeping the header on each part', () => {
    const huge = 'The tenant shall maintain the premises in good order. '.repeat(200);
    const chunks = chunkBlocks(
      [
        {
          type: 'table',
          header: ['Clause', 'Text'],
          rows: [
            ['1', huge],
            ['2', 'short'],
          ],
          page: 1,
        },
      ],
      { title: 'T' },
    );
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.content.startsWith('| Clause | Text |')).toBe(true);
      expect(c.tokenCount).toBeLessThanOrEqual(700);
    }
  });

  it('handles a table with a huge number of rows', () => {
    const rows = Array.from({ length: 150_000 }, (_, i) => [String(i)]);
    expect(() =>
      chunkBlocks([{ type: 'table', header: ['n'], rows, page: null }], { title: 'T' }),
    ).not.toThrow();
  });

  it('caps the embedded text, whatever the title and headings', () => {
    const [chunk] = chunkBlocks(
      [
        { type: 'heading', level: 1, text: 'Heading '.repeat(2000), page: null },
        { type: 'paragraph', text: 'Body text.', page: null },
      ],
      { title: 'Title '.repeat(2000) },
    );
    expect(estimateTokens(chunk!.embedText)).toBeLessThanOrEqual(MAX_EMBED_TOKENS);
  });
});
