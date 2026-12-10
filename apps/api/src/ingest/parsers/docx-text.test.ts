import { describe, expect, it } from 'vitest';
import { makeDocx } from '../../test/fixtures.js';
import { parseDocx } from './docx.js';
import { parseMarkdown, parsePlainText } from './text.js';

describe('parseDocx', () => {
  it('keeps headings, paragraphs and tables', async () => {
    const docx = await makeDocx([
      { heading: 'Leave Policy' },
      'Employees receive 25 days of paid leave per year.',
      { heading: 'Carry-over', level: 2 },
      {
        table: [
          ['Grade', 'Max carry-over'],
          ['A', '5 days'],
          ['B', '10 days'],
        ],
      },
    ]);
    const { blocks, pageCount } = await parseDocx(docx);
    expect(pageCount).toBeNull();
    expect(blocks).toEqual([
      { type: 'heading', level: 1, text: 'Leave Policy', page: null },
      { type: 'paragraph', text: 'Employees receive 25 days of paid leave per year.', page: null },
      { type: 'heading', level: 2, text: 'Carry-over', page: null },
      {
        type: 'table',
        header: ['Grade', 'Max carry-over'],
        rows: [
          ['A', '5 days'],
          ['B', '10 days'],
        ],
        page: null,
      },
    ]);
  });

  it('rejects a damaged file with a clear message', async () => {
    await expect(parseDocx(Buffer.from('PK\u0003\u0004 not really a zip'))).rejects.toThrow(
      /couldn't be read/,
    );
  });
});

describe('parseMarkdown', () => {
  it('parses headings, paragraphs, lists, code and pipe tables', () => {
    const md = [
      '# Handbook',
      '',
      'Intro line one',
      'continues here.',
      '',
      '## Prices',
      '',
      '| Plan | Monthly |',
      '| --- | ---: |',
      '| Basic | $10 |',
      '| Pro \\| Team | $25 |',
      '',
      '- first item',
      '- second item',
      '',
      '```',
      'const x = 1;',
      '```',
    ].join('\n');
    expect(parseMarkdown(md).blocks).toEqual([
      { type: 'heading', level: 1, text: 'Handbook', page: null },
      { type: 'paragraph', text: 'Intro line one continues here.', page: null },
      { type: 'heading', level: 2, text: 'Prices', page: null },
      {
        type: 'table',
        header: ['Plan', 'Monthly'],
        rows: [
          ['Basic', '$10'],
          ['Pro | Team', '$25'],
        ],
        page: null,
      },
      { type: 'paragraph', text: '- first item', page: null },
      { type: 'paragraph', text: '- second item', page: null },
      { type: 'paragraph', text: 'const x = 1;', page: null },
    ]);
  });
});

describe('parsePlainText', () => {
  it('splits paragraphs on blank lines, handles CRLF and BOM, and spots ALL-CAPS headings', () => {
    const txt =
      '﻿TERMS OF SERVICE\r\n\r\nYou agree to\r\nthese terms.\r\n\r\n\r\nSecond paragraph.';
    expect(parsePlainText(txt).blocks).toEqual([
      { type: 'heading', level: 2, text: 'TERMS OF SERVICE', page: null },
      { type: 'paragraph', text: 'You agree to these terms.', page: null },
      { type: 'paragraph', text: 'Second paragraph.', page: null },
    ]);
  });
});
