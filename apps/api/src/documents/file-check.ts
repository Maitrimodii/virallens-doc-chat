import { open } from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromFile } from 'file-type';
import type { DocumentFormat } from '@virallens/shared';
import { HttpError } from '../http/errors.js';

export const FORMAT_MIME: Record<DocumentFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

const EXTENSION_FORMAT: Record<string, DocumentFormat> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.txt': 'txt',
  '.md': 'md',
  '.markdown': 'md',
};

const UNSUPPORTED =
  'Unsupported file type. Upload a PDF, Word (.docx), plain text (.txt) or Markdown (.md) file.';

/** How much of a text file to inspect for binary content. */
const TEXT_SNIFF_BYTES = 1024 * 1024;

/**
 * Decides a file's format from its bytes, not from the name or the client's
 * Content-Type, and rejects anything whose contents don't match its extension
 * (e.g. an executable renamed to .pdf).
 */
export async function detectFormat(
  filePath: string,
  originalName: string,
): Promise<DocumentFormat> {
  const ext = path.extname(originalName).toLowerCase();
  const claimed = EXTENSION_FORMAT[ext];
  if (!claimed) throw new HttpError(415, UNSUPPORTED);

  const sniffed = await fileTypeFromFile(filePath);

  if (claimed === 'pdf' || claimed === 'docx') {
    if (sniffed?.ext !== claimed) {
      throw new HttpError(
        415,
        `This file isn't a valid ${claimed.toUpperCase()}, even though it's named like one.`,
      );
    }
    return claimed;
  }

  // txt / md: no magic number, so require "no recognised binary signature" and valid UTF-8 without NUL bytes.
  if (sniffed) throw new HttpError(415, UNSUPPORTED);
  if (!(await looksLikeUtf8Text(filePath))) {
    throw new HttpError(
      415,
      'This file contains binary data, not text. Upload a UTF-8 text or Markdown file.',
    );
  }
  return claimed;
}

async function looksLikeUtf8Text(filePath: string): Promise<boolean> {
  const handle = await open(filePath, 'r');
  try {
    const buf = Buffer.alloc(TEXT_SNIFF_BYTES);
    const { bytesRead } = await handle.read(buf, 0, TEXT_SNIFF_BYTES, 0);
    const sample = buf.subarray(0, bytesRead);
    if (sample.includes(0)) return false;
    // Trim up to 3 trailing bytes so a multi-byte character cut at the sample edge isn't treated as invalid.
    for (let trim = 0; trim <= 3 && trim <= sample.length; trim++) {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, sample.length - trim));
        return true;
      } catch {
        // try a shorter slice
      }
    }
    return false;
  } finally {
    await handle.close();
  }
}

/** Display name: the base name only, with control characters removed and length capped. */
export function cleanFilename(name: string): string {
  const base = path.basename(name.replace(/\\/g, '/'));
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (cleaned || 'document').slice(0, 255);
}

export function titleFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  return (withoutExt.replace(/[_]+/g, ' ').trim() || filename).slice(0, 200);
}

export function extensionFor(format: DocumentFormat): string {
  return `.${format}`;
}
