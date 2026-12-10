import { PermanentIngestError, type ParsedDocument } from '../blocks.js';
import { parseDocx } from './docx.js';
import { parsePdf } from './pdf.js';
import { parseMarkdown, parsePlainText } from './text.js';

export async function parseDocument(mimeType: string, data: Buffer): Promise<ParsedDocument> {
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
