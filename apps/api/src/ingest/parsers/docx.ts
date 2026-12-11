import mammoth from 'mammoth';
import { parse, type HTMLElement } from 'node-html-parser';
import { PermanentIngestError, type Block, type ParsedDocument } from '../blocks.js';
import { assertUnzippedSizeWithin } from './zip-guard.js';

/** DOCX → HTML (mammoth keeps headings, lists and tables) → blocks. DOCX has no fixed pages. */
export async function parseDocx(data: Buffer): Promise<ParsedDocument> {
  assertUnzippedSizeWithin(data);
  let html: string;
  try {
    html = (
      await mammoth.convertToHtml(
        { buffer: data },
        // Only text is used: don't unpack images and inline them as base64.
        { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) },
      )
    ).value;
  } catch {
    throw new PermanentIngestError(
      "This Word document couldn't be read. It may be damaged; try re-saving it as .docx.",
    );
  }
  const root = parse(html);
  const blocks: Block[] = [];
  for (const el of root.childNodes) {
    if (el.nodeType === 1) walk(el as HTMLElement, blocks);
  }
  return { blocks, pageCount: null };
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Cells longer than this in a one- or two-column table mean it's used for layout. */
const LAYOUT_CELL_CHARS = 600;

const childrenTagged = (el: HTMLElement, ...tags: string[]) =>
  el.childNodes.filter(
    (n): n is HTMLElement =>
      n.nodeType === 1 && tags.includes((n as HTMLElement).tagName?.toLowerCase()),
  );

/** A table's own rows, directly or inside thead/tbody/tfoot. */
const directRows = (table: HTMLElement) => [
  ...childrenTagged(table, 'tr'),
  ...childrenTagged(table, 'thead', 'tbody', 'tfoot').flatMap((g) => childrenTagged(g, 'tr')),
];

function walk(el: HTMLElement, out: Block[]): void {
  const tag = el.tagName?.toLowerCase();
  const heading = tag?.match(/^h([1-6])$/);
  if (heading) {
    const text = clean(el.text);
    if (text) out.push({ type: 'heading', level: Number(heading[1]), text, page: null });
    return;
  }
  if (tag === 'table') {
    // Only this table's own rows and cells: a nested table's rows are part of its cell's
    // text already, and listing them again would duplicate them.
    const rows = directRows(el)
      .map((tr) => childrenTagged(tr, 'th', 'td').map((cell) => clean(cell.text)))
      .filter((r) => r.some(Boolean));
    if (rows.length === 0) return;
    const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
    // A layout table (a CV or form with whole sections in one or two columns) is prose.
    const longest = rows.reduce((m, r) => r.reduce((n, c) => Math.max(n, c.length), m), 0);
    if (width <= 2 && longest > LAYOUT_CELL_CHARS) {
      for (const cell of rows.flat())
        if (cell) out.push({ type: 'paragraph', text: cell, page: null });
      return;
    }
    const padded = rows.map((r) => [...r, ...Array<string>(width - r.length).fill('')]);
    const [header, ...body] = padded;
    if (body.length === 0)
      out.push({ type: 'paragraph', text: header!.filter(Boolean).join(' | '), page: null });
    else out.push({ type: 'table', header: header!, rows: body, page: null });
    return;
  }
  if (tag === 'ul' || tag === 'ol') {
    el.querySelectorAll('li').forEach((li, i) => {
      // Only the item's own text; nested lists are visited as their own <li>s.
      const own = clean(
        li.childNodes
          .filter(
            (n) =>
              (n as HTMLElement).tagName?.toLowerCase() !== 'ul' &&
              (n as HTMLElement).tagName?.toLowerCase() !== 'ol',
          )
          .map((n) => n.text)
          .join(' '),
      );
      if (own)
        out.push({
          type: 'paragraph',
          text: `${tag === 'ol' ? `${i + 1}.` : '•'} ${own}`,
          page: null,
        });
    });
    return;
  }
  const text = clean(el.text);
  if (text) out.push({ type: 'paragraph', text, page: null });
}
