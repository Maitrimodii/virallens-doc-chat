/**
 * The format-neutral structure every parser produces. The chunker only sees blocks,
 * so PDF, DOCX, TXT and MD all get the same chunking and citation behaviour.
 */
export type Block =
  | { type: 'heading'; level: number; text: string; page: number | null }
  | { type: 'paragraph'; text: string; page: number | null; pageEnd?: number | null }
  | {
      type: 'table';
      header: string[];
      rows: string[][];
      page: number | null;
      pageEnd?: number | null;
    };

export interface ParsedDocument {
  blocks: Block[];
  /** Only for paged formats (PDF). */
  pageCount: number | null;
}

/**
 * A failure that retrying won't fix (corrupt file, scanned PDF, no text).
 * `message` is shown to the user, so it must be plain language and contain no document content.
 */
export class PermanentIngestError extends Error {
  readonly permanent = true;
}
