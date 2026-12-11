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

function walk(el: HTMLElement, out: Block[]): void {
  const tag = el.tagName?.toLowerCase();
  const heading = tag?.match(/^h([1-6])$/);
  if (heading) {
    const text = clean(el.text);
    if (text) out.push({ type: 'heading', level: Number(heading[1]), text, page: null });
    return;
  }
  if (tag === 'table') {
    const rows = el
      .querySelectorAll('tr')
      .map((tr) => tr.querySelectorAll('th,td').map((cell) => clean(cell.text)))
      .filter((r) => r.some(Boolean));
    if (rows.length === 0) return;
    const width = Math.max(...rows.map((r) => r.length));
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
