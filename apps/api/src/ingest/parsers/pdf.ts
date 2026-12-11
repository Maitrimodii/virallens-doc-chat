import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TextItem } from 'pdfjs-dist/types/src/display/api.js';
import { PermanentIngestError, type Block, type ParsedDocument } from '../blocks.js';

/**
 * Layout-aware PDF text extraction.
 *
 * pdfjs gives positioned text runs. We rebuild lines from their y-coordinates,
 * split each line into cells wherever there is a column-sized horizontal gap, and
 * treat consecutive multi-cell lines as a table (columns = overlapping x-ranges).
 * Everything else becomes headings (by font size) and paragraphs. Lines repeated at
 * the top/bottom of most pages (running headers, footers, page numbers) are dropped.
 */

export const MAX_PDF_PAGES = 2000;
/** A page with fewer non-space characters than this counts as having no text layer. */
const MIN_CHARS_PER_PAGE = 25;
/** If more than this share of pages have no text layer, treat the PDF as scanned. */
const SCANNED_PAGE_RATIO = 0.6;

interface Run {
  str: string;
  x: number;
  x1: number;
  y: number;
  size: number;
}

interface Cell {
  x0: number;
  x1: number;
  text: string;
}

interface Line {
  page: number;
  y: number;
  size: number;
  cells: Cell[];
  text: string;
  /** Position on the page from the top, 0..1. */
  relY: number;
}

export async function parsePdf(data: Uint8Array): Promise<ParsedDocument> {
  const task = getDocument({ data, verbosity: 0, stopAtErrors: false });
  let pdf;
  try {
    pdf = await task.promise;
  } catch (err) {
    await task.destroy().catch(() => undefined);
    const name = (err as Error)?.name ?? '';
    if (name === 'PasswordException') {
      throw new PermanentIngestError(
        'This PDF is password-protected. Remove the password and upload it again.',
      );
    }
    throw new PermanentIngestError(
      "This PDF couldn't be read. It may be damaged; try re-exporting it.",
    );
  }

  try {
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new PermanentIngestError(
        `This PDF has ${pdf.numPages} pages; the limit is ${MAX_PDF_PAGES}.`,
      );
    }

    const lines: Line[] = [];
    let pagesWithoutText = 0;
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const { width, height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const runs = toRuns(content.items as TextItem[]);
      const chars = runs.reduce((n, r) => n + r.str.replace(/\s/g, '').length, 0);
      if (chars < MIN_CHARS_PER_PAGE) pagesWithoutText++;
      for (const line of readingOrder(runs, width))
        lines.push({ ...line, page: p, relY: 1 - line.y / height });
      page.cleanup();
    }

    if (pdf.numPages > 0 && pagesWithoutText / pdf.numPages > SCANNED_PAGE_RATIO) {
      throw new PermanentIngestError(
        "This PDF looks scanned (its pages are images with no text layer). OCR isn't supported yet, so it can't be searched.",
      );
    }

    const kept = dropRunningHeadersAndFooters(lines, pdf.numPages);
    return { blocks: linesToBlocks(kept), pageCount: pdf.numPages };
  } finally {
    await task.destroy();
  }
}

function toRuns(items: TextItem[]): Run[] {
  const runs: Run[] = [];
  for (const it of items) {
    // pdfjs inserts whitespace-only items to bridge gaps; they would hide column gaps.
    if (!it.str || !it.str.trim()) continue;
    const [a, b, , , x, y] = it.transform as number[];
    const size = Math.hypot(a ?? 0, b ?? 0) || it.height || 10;
    // Skip rotated text (e.g. vertical margin labels); it doesn't belong to the reading flow.
    if (Math.abs(b ?? 0) > 0.01 * size) continue;
    runs.push({ str: it.str, x: x ?? 0, x1: (x ?? 0) + it.width, y: y ?? 0, size });
  }
  return runs;
}

/**
 * Lines in reading order. Most pages are one column: lines top to bottom. A two-column page
 * (a paper, a newsletter) read that way interleaves its columns line by line, so when there's
 * a gutter, each column is read top to bottom, left then right. Text spanning the gutter
 * (a title, a full-width figure caption) stays where it is and divides the page into bands.
 */
function readingOrder(runs: Run[], pageWidth: number): Omit<Line, 'page' | 'relY'>[] {
  const gutter = findGutter(runs, pageWidth);
  if (gutter === null) return buildLines(runs);
  const spanning = buildLines(runs.filter((r) => r.x < gutter && r.x1 > gutter));
  const left = buildLines(runs.filter((r) => r.x1 <= gutter));
  const right = buildLines(runs.filter((r) => r.x >= gutter));

  // Bands between spanning lines, top to bottom (pdf y grows upwards).
  const cuts = spanning.map((l) => l.y).sort((a, b) => b - a);
  const band = (y: number) => cuts.filter((c) => c > y).length;
  const out: Omit<Line, 'page' | 'relY'>[] = [];
  for (let b = 0; b <= cuts.length; b++) {
    if (b > 0) out.push(...spanning.filter((l) => l.y === cuts[b - 1]));
    out.push(...left.filter((l) => band(l.y) === b), ...right.filter((l) => band(l.y) === b));
  }
  return out;
}

/**
 * The x of a column gutter, or null for a one-column page. A gutter is a vertical strip in
 * the middle half of the page that (almost) no text crosses, with substantial prose on both
 * sides. A table's columns are short cells, so a 2-column table isn't mistaken for one.
 */
function findGutter(runs: Run[], pageWidth: number): number | null {
  const chars = (rs: Run[]) => rs.reduce((n, r) => n + r.str.length, 0);
  const total = chars(runs);
  if (total < 400) return null;
  let best: { x: number; score: number } | null = null;
  for (let x = pageWidth * 0.25; x <= pageWidth * 0.75; x += 2) {
    const crossing = runs.filter((r) => r.x < x && r.x1 > x);
    if (chars(crossing) > total * 0.05) continue;
    const leftChars = chars(runs.filter((r) => r.x1 <= x));
    const rightChars = chars(runs.filter((r) => r.x >= x));
    const score = Math.min(leftChars, rightChars);
    if (score >= total * 0.25 && (!best || score > best.score)) best = { x, score };
  }
  if (!best) return null;
  const x = best.x;
  // Both sides must read as prose: enough lines, of a typical prose length.
  for (const side of [runs.filter((r) => r.x1 <= x), runs.filter((r) => r.x >= x)]) {
    const lines = buildLines(side);
    const avg = lines.reduce((n, l) => n + l.text.length, 0) / Math.max(1, lines.length);
    if (lines.length < 5 || avg < 30) return null;
  }
  return x;
}

function buildLines(runs: Run[]): Omit<Line, 'page' | 'relY'>[] {
  const sorted = [...runs].sort((r1, r2) => r2.y - r1.y || r1.x - r2.x);
  const groups: Run[][] = [];
  for (const run of sorted) {
    const current = groups[groups.length - 1];
    const ref = current?.[0];
    if (current && ref && Math.abs(ref.y - run.y) <= Math.max(ref.size, run.size) * 0.45)
      current.push(run);
    else groups.push([run]);
  }
  return groups.map((group) => {
    group.sort((r1, r2) => r1.x - r2.x);
    const size = median(group.map((r) => r.size));
    const cells: Cell[] = [];
    for (const run of group) {
      const last = cells[cells.length - 1];
      const gap = last ? run.x - last.x1 : Infinity;
      if (last && gap < size * 1.0) {
        const needsSpace =
          gap > size * 0.12 && !last.text.endsWith(' ') && !run.str.startsWith(' ');
        last.text += (needsSpace ? ' ' : '') + run.str;
        last.x1 = Math.max(last.x1, run.x1);
      } else {
        cells.push({ x0: run.x, x1: run.x1, text: run.str });
      }
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    const nonEmpty = cells.filter((c) => c.text);
    return {
      y: median(group.map((r) => r.y)),
      size,
      cells: nonEmpty,
      text: nonEmpty.map((c) => c.text).join(' '),
    };
  });
}

function normaliseBoilerplate(text: string): string {
  return text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

const PAGE_NUMBER = /^(page\s*)?#(\s*(of|\/)\s*#)?$/;

function dropRunningHeadersAndFooters(lines: Line[], pageCount: number): Line[] {
  const inMargin = (l: Line) => l.relY < 0.1 || l.relY > 0.9;
  const pagesPerText = new Map<string, Set<number>>();
  for (const l of lines) {
    if (!inMargin(l)) continue;
    const key = normaliseBoilerplate(l.text);
    const pages = pagesPerText.get(key) ?? new Set<number>();
    pages.add(l.page);
    pagesPerText.set(key, pages);
  }
  return lines.filter((l) => {
    if (!inMargin(l)) return true;
    const key = normaliseBoilerplate(l.text);
    if (PAGE_NUMBER.test(key)) return false;
    const repeatedOn = pagesPerText.get(key)?.size ?? 0;
    return !(repeatedOn >= 2 && repeatedOn >= pageCount * 0.5);
  });
}

function linesToBlocks(lines: Line[]): Block[] {
  if (lines.length === 0) return [];
  const bodySize = mostCommonSize(lines);
  const headingSizes = [
    ...new Set(lines.filter((l) => isHeading(l, bodySize)).map((l) => Math.round(l.size))),
  ].sort((a, b) => b - a);

  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const table = takeTable(lines, i);
    if (table) {
      blocks.push(table.block);
      i = table.next;
      continue;
    }
    const line = lines[i]!;
    if (isHeading(line, bodySize)) {
      const level = Math.min(headingSizes.indexOf(Math.round(line.size)) + 1, 6) || 1;
      blocks.push({ type: 'heading', level, text: line.text, page: line.page });
      i++;
      continue;
    }
    // Paragraph: consecutive body lines without a large vertical gap or size change.
    let text = line.text;
    let pageEnd = line.page;
    let prev = line;
    i++;
    while (i < lines.length) {
      const next = lines[i]!;
      if (isHeading(next, bodySize) || takeTable(lines, i)) break;
      const samePage = next.page === prev.page;
      const gap = samePage ? prev.y - next.y : 0;
      if (samePage && (gap > prev.size * 1.75 || gap < 0)) break;
      if (Math.abs(next.size - prev.size) > prev.size * 0.15) break;
      text = joinLines(text, next.text);
      pageEnd = next.page;
      prev = next;
      i++;
    }
    blocks.push({ type: 'paragraph', text, page: line.page, pageEnd });
  }
  return blocks;
}

function isHeading(line: Line, bodySize: number): boolean {
  return line.size >= bodySize * 1.15 && line.text.length <= 150 && /\p{L}/u.test(line.text);
}

function joinLines(a: string, b: string): string {
  // Re-join words hyphenated across a line break ("agree-" + "ment").
  if (/[\p{L}]-$/u.test(a) && /^\p{Ll}/u.test(b)) return a.slice(0, -1) + b;
  return `${a} ${b}`;
}

/**
 * Tries to read a table starting at lines[start]: a run of 2+ lines with 2+ cells,
 * vertically close, on one page. Single-cell lines sandwiched inside the run are
 * kept (wrapped cell text or row-group labels).
 */
function takeTable(lines: Line[], start: number): { block: Block; next: number } | null {
  const first = lines[start];
  if (!first || first.cells.length < 2) return null;
  const run: Line[] = [first];
  let j = start + 1;
  while (j < lines.length) {
    const next = lines[j]!;
    const prev = run[run.length - 1]!;
    if (next.page !== prev.page || prev.y - next.y > prev.size * 2.6) break;
    if (next.cells.length >= 2) {
      run.push(next);
      j++;
      continue;
    }
    const after = lines[j + 1];
    if (
      after &&
      after.page === next.page &&
      after.cells.length >= 2 &&
      next.y - after.y <= next.size * 2.6 &&
      next.text.length <= 80
    ) {
      run.push(next);
      j++;
      continue;
    }
    break;
  }
  if (run.filter((l) => l.cells.length >= 2).length < 2) return null;

  const multiCells = run.flatMap((l) => (l.cells.length >= 2 ? l.cells : []));
  // Long "cells" mean prose laid out in two columns (e.g. a paper), not a table.
  const avgCellLength = multiCells.reduce((n, c) => n + c.text.length, 0) / multiCells.length;
  if (avgCellLength > 45) return null;

  const columns = columnRanges(multiCells);
  if (columns.length < 2 || columns.length > 15) return null;

  const rows: string[][] = [];
  let prevLine: Line | undefined;
  for (const line of run) {
    const row = columns.map(() => '');
    for (const cell of line.cells) {
      const col = bestColumn(columns, cell);
      row[col] = row[col] ? `${row[col]} ${cell.text}` : cell.text;
    }
    const previous = rows[rows.length - 1];
    const tight = prevLine ? prevLine.y - line.y <= line.size * 1.45 : false;
    const onlyFirst = Boolean(row[0]) && row.slice(1).every((v) => !v);
    const reads_as_continuation =
      /^\p{Ll}/u.test(row[0] ?? '') ||
      /([,&/-]|\b(and|or|of|for|the|to|in|with))$/i.test(previous?.[0] ?? '');
    prevLine = line;
    // A first-column-only line at normal line spacing that reads on from the row above is a wrapped cell
    // (otherwise it's a row-group label like "Operating expenses" and stays its own row).
    if (previous && tight && onlyFirst && reads_as_continuation) {
      previous[0] = `${previous[0]} ${row[0]}`;
      continue;
    }
    // A line with an empty first column continues the previous row's wrapped cells.
    if (previous && !row[0] && line.cells.length < columns.length) {
      row.forEach((v, k) => {
        if (v) previous[k] = previous[k] ? `${previous[k]} ${v}` : v;
      });
    } else {
      rows.push(row);
    }
  }
  if (rows.length < 2) return null;
  const [header, ...body] = rows;
  return {
    block: {
      type: 'table',
      header: header!,
      rows: body,
      page: first.page,
      pageEnd: run[run.length - 1]!.page,
    },
    next: j,
  };
}

/** Merges overlapping horizontal extents into column ranges, left to right. */
function columnRanges(cells: Cell[]): { x0: number; x1: number }[] {
  const sorted = [...cells].sort((a, b) => a.x0 - b.x0);
  const cols: { x0: number; x1: number }[] = [];
  for (const c of sorted) {
    const last = cols[cols.length - 1];
    if (last && c.x0 <= last.x1 + 2) last.x1 = Math.max(last.x1, c.x1);
    else cols.push({ x0: c.x0, x1: c.x1 });
  }
  return cols;
}

function bestColumn(cols: { x0: number; x1: number }[], cell: Cell): number {
  let best = 0;
  let bestScore = -Infinity;
  cols.forEach((col, k) => {
    const overlap = Math.min(col.x1, cell.x1) - Math.max(col.x0, cell.x0);
    const score =
      overlap > 0 ? overlap : -Math.abs((col.x0 + col.x1) / 2 - (cell.x0 + cell.x1) / 2);
    if (score > bestScore) {
      bestScore = score;
      best = k;
    }
  });
  return best;
}

function mostCommonSize(lines: Line[]): number {
  const weight = new Map<number, number>();
  for (const l of lines) {
    const s = Math.round(l.size * 2) / 2;
    weight.set(s, (weight.get(s) ?? 0) + l.text.length);
  }
  return [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}
