import { PermanentIngestError, type Block, type ParsedDocument } from '../blocks.js';
import { parseDocx } from './docx.js';
import { parsePdf } from './pdf.js';
import { parseMarkdown, parsePlainText } from './text.js';

/** Postgres text can't hold NUL, and it carries no meaning in a document: drop it everywhere. */
const clean = (s: string) => s.replaceAll('\u0000', '');

function withoutNul(doc: ParsedDocument): ParsedDocument {
  const blocks = doc.blocks.map((b): Block =>
    b.type === 'table'
      ? { ...b, header: b.header.map(clean), rows: b.rows.map((r) => r.map(clean)) }
      : { ...b, text: clean(b.text) },
  );
  return { ...doc, blocks };
}

export async function parseDocument(mimeType: string, data: Buffer): Promise<ParsedDocument> {
  return withoutNul(await parseByType(mimeType, data));
}

async function parseByType(mimeType: string, data: Buffer): Promise<ParsedDocument> {
  switch (mimeType) {
    case 'application/pdf':
      return parsePdf(new Uint8Array(data));
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return parseDocx(data);
    case 'text/markdown':
      return parseMarkdown(data.toString('utf8'));
    case 'text/plain':
      return parsePlainText(data.toString('utf8'));
    default:
      throw new PermanentIngestError('This file type is not supported.');
  }
}
