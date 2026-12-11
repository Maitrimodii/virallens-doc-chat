import { describe, expect, it } from 'vitest';
import { makePdf, makeReportPdf, makeScannedPdf } from '../../test/fixtures.js';
import type { Block } from '../blocks.js';
import { parsePdf } from './pdf.js';

const lorem =
  'The tenant shall pay rent monthly in advance. Payments are due on the first business day of each month and must be made by bank transfer to the account named in Schedule 2. Late payments accrue interest at four percent above the base rate.';

function tables(blocks: Block[]) {
  return blocks.filter((b): b is Extract<Block, { type: 'table' }> => b.type === 'table');
}
function texts(blocks: Block[]) {
  return blocks.map((b) => (b.type === 'table' ? '' : b.text)).join('\n');
}

describe('parsePdf', () => {
  it('reads a minimal PDF', async () => {
    const parsed = await parsePdf(new Uint8Array(makePdf('Hello from a tiny PDF document')));
    expect(parsed.pageCount).toBe(1);
    expect(texts(parsed.blocks)).toContain('Hello from a tiny PDF document');
  });

  it('detects headings and keeps wrapped paragraph lines together', async () => {
    const pdf = await makeReportPdf([
      { kind: 'heading', text: 'Rental Terms' },
      { kind: 'paragraph', text: lorem },
    ]);
    const { blocks } = await parsePdf(new Uint8Array(pdf));
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 1, text: 'Rental Terms', page: 1 });
    const para = blocks.find((b) => b.type === 'paragraph');
    expect(para && para.type === 'paragraph' && para.text).toBe(lorem);
  });

  it('rebuilds a table with right-aligned numbers and a wrapped cell', async () => {
    const pdf = await makeReportPdf([
      { kind: 'heading', text: 'Fees' },
      {
        kind: 'table',
        columns: [72, 260, 380],
        align: ['left', 'right', 'right'],
        rows: [
          ['Item', 'Quantity', 'Unit price'],
          ['Annual maintenance contract for all equipment', '1', '$12,400.00'],
          ['Cleaning', '52', '$85.00'],
          ['Parking permit', '2', '$300.00'],
        ],
      },
    ]);
    const [table] = tables((await parsePdf(new Uint8Array(pdf))).blocks);
    expect(table).toBeDefined();
    expect(table!.header).toEqual(['Item', 'Quantity', 'Unit price']);
    expect(table!.rows).toEqual([
      ['Annual maintenance contract for all equipment', '1', '$12,400.00'],
      ['Cleaning', '52', '$85.00'],
      ['Parking permit', '2', '$300.00'],
    ]);
  });

  it('keeps a row-group label as its own row', async () => {
    const pdf = await makeReportPdf([
      {
        kind: 'table',
        columns: [72, 300, 420],
        align: ['left', 'right', 'right'],
        rows: [
          ['Line item', '2023', '2024'],
          ['Revenue', '1,200', '1,450'],
          ['Operating expenses', '', ''],
          ['Salaries', '600', '640'],
          ['Rent', '120', '125'],
        ],
      },
    ]);
    const [table] = tables((await parsePdf(new Uint8Array(pdf))).blocks);
    expect(table!.rows).toEqual([
      ['Revenue', '1,200', '1,450'],
      ['Operating expenses', '', ''],
      ['Salaries', '600', '640'],
      ['Rent', '120', '125'],
    ]);
  });

  it('does not mistake ordinary paragraphs for tables', async () => {
    const pdf = await makeReportPdf([
      { kind: 'paragraph', text: lorem },
      { kind: 'paragraph', text: lorem },
    ]);
    expect(tables((await parsePdf(new Uint8Array(pdf))).blocks)).toHaveLength(0);
  });

  it('reads a two-column page column by column, not line by line across both', async () => {
    const left =
      'Background. The study followed four hundred households over two years. Each household recorded its energy use weekly. Most households used more energy in winter than in summer. Heating accounted for the largest share of the increase.';
    const right =
      'Results. Smart thermostats cut heating demand by eleven percent on average. The effect was largest in older homes with poor insulation. Households that checked the app daily saved the most. Savings persisted through the second winter.';
    const pdf = await makeReportPdf([
      { kind: 'heading', text: 'Home Energy Study' },
      { kind: 'columns', left, right },
    ]);
    const { blocks } = await parsePdf(new Uint8Array(pdf));
    const all = texts(blocks).replace(/\s+/g, ' ');
    expect(blocks[0]).toMatchObject({ type: 'heading', text: 'Home Energy Study' });
    // Each column reads as its own continuous text, the left one first.
    expect(all).toContain(left);
    expect(all).toContain(right);
    expect(all.indexOf(left)).toBeLessThan(all.indexOf(right));
  });

  it('drops running headers and page-number footers but keeps page numbers on blocks', async () => {
    const pdf = await makeReportPdf(
      [
        { kind: 'heading', text: 'Part One' },
        { kind: 'paragraph', text: 'Content on the first page.' },
        { kind: 'pageBreak' },
        { kind: 'heading', text: 'Part Two' },
        { kind: 'paragraph', text: 'Content on the second page.' },
        { kind: 'pageBreak' },
        { kind: 'heading', text: 'Part Three' },
        { kind: 'paragraph', text: 'Content on the third page.' },
      ],
      { header: 'ACME Corp - Confidential' },
    );
    const parsed = await parsePdf(new Uint8Array(pdf));
    const all = texts(parsed.blocks);
    expect(parsed.pageCount).toBe(3);
    expect(all).not.toContain('ACME Corp');
    expect(all).not.toMatch(/Page \d/);
    const second = parsed.blocks.find(
      (b) => b.type === 'paragraph' && b.text.includes('second page'),
    );
    expect(second?.page).toBe(2);
  });

  it('drops a running header even in a two-page document', async () => {
    const pdf = await makeReportPdf(
      [
        { kind: 'paragraph', text: 'First page body.' },
        { kind: 'pageBreak' },
        { kind: 'paragraph', text: 'Second page body.' },
      ],
      { header: 'ACME Ltd - Internal' },
    );
    expect(texts((await parsePdf(new Uint8Array(pdf))).blocks)).not.toContain('ACME');
  });

  it('keeps margin text that appears on only one page', async () => {
    const pdf = await makeReportPdf([{ kind: 'paragraph', text: 'Only page.' }], {
      header: 'Draft for review',
    });
    expect(texts((await parsePdf(new Uint8Array(pdf))).blocks)).toContain('Draft for review');
  });

  it('rejects a scanned (image-only) PDF with a clear message', async () => {
    await expect(parsePdf(new Uint8Array(await makeScannedPdf()))).rejects.toThrow(/scanned/i);
  });

  it('rejects a corrupt PDF with a clear message', async () => {
    const corrupt = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2000, 0x41)]);
    await expect(parsePdf(new Uint8Array(corrupt))).rejects.toThrow(/couldn't be read|scanned/i);
  });
});
