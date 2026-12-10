import type { Block, ParsedDocument } from '../blocks.js';

/** Markdown: ATX headings, pipe tables, fenced code, paragraphs. */
export function parseMarkdown(source: string): ParsedDocument {
  const lines = normalise(source).split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    const text = para.join(' ').replace(/\s+/g, ' ').trim();
    if (text) blocks.push({ type: 'paragraph', text, page: null });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = line.match(/^\s*(```|~~~)/);
    if (fence) {
      flush();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) code.push(lines[i++]!);
      const text = code.join('\n').trim();
      if (text) blocks.push({ type: 'paragraph', text, page: null });
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flush();
      blocks.push({ type: 'heading', level: heading[1]!.length, text: heading[2]!, page: null });
      continue;
    }
    if (isTableRow(line) && isTableSeparator(lines[i + 1] ?? '')) {
      flush();
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i]!)) rows.push(splitRow(lines[i++]!));
      i--;
      blocks.push({ type: 'table', header, rows, page: null });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // Keep list items as separate paragraphs so they don't run together.
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) flush();
    para.push(line.trim());
  }
  flush();
  return { blocks, pageCount: null };
}

/** Plain text: blank-line paragraphs; short ALL-CAPS lines on their own are treated as headings. */
export function parsePlainText(source: string): ParsedDocument {
  const blocks: Block[] = [];
  for (const chunk of normalise(source).split(/\n\s*\n/)) {
    const text = chunk.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const isCapsHeading =
      !chunk.trim().includes('\n') &&
      text.length <= 80 &&
      /\p{Lu}{3}/u.test(text) &&
      text === text.toUpperCase();
    blocks.push(
      isCapsHeading
        ? { type: 'heading', level: 2, text, page: null }
        : { type: 'paragraph', text, page: null },
    );
  }
  return { blocks, pageCount: null };
}

function normalise(s: string): string {
  return s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function isTableRow(line: string): boolean {
  return /^\s*\|.*\|\s*$/.test(line);
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, '|').trim());
}
