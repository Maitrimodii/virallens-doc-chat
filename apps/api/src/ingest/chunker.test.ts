import { describe, expect, it } from 'vitest';
import type { Block } from './blocks.js';
import { chunkBlocks, estimateTokens } from './chunker.js';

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
});
