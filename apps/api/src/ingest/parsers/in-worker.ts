import { Worker } from 'node:worker_threads';
import { PermanentIngestError, type ParsedDocument } from '../blocks.js';

export interface ParseRequest {
  mimeType: string;
  data: ArrayBuffer;
}

export type ParseReply = { ok: true; doc: ParsedDocument } | { ok: false; message: string | null };

export interface ParseLimits {
  /** A parse still running after this is stopped and the file rejected. */
  timeoutMs: number;
  /** Heap cap for the worker, so one hostile file can't take the API down with it. */
  maxHeapMb: number;
}

export const DEFAULT_PARSE_LIMITS: ParseLimits = { timeoutMs: 120_000, maxHeapMb: 1024 };

const UNREADABLE =
  "This file couldn't be read. It may be damaged; try re-saving or exporting it again.";
export const TOO_SLOW =
  'This file took too long to read. Try splitting it into smaller files and uploading those.';
export const TOO_BIG =
  'This file is too large or complex to read. Try splitting it into smaller files and uploading those.';

/**
 * The worker's entry file. In the build, tsup bundles this module into dist/index.js and emits
 * the worker as dist/parse-worker.js beside it. From source (tsx, vitest), a small .mjs
 * starter registers tsx and then loads parse-worker.ts.
 */
const workerEntry = (): URL =>
  import.meta.url.endsWith('.ts')
    ? new URL('./parse-worker-source.mjs', import.meta.url)
    : new URL('./parse-worker.js', import.meta.url);

/**
 * Parses files on worker threads, so a large PDF or DOCX doesn't block the event loop (and
 * every request with it) while it's read.
 *
 * Each worker takes one file at a time. Starting one costs a few hundred milliseconds (it
 * loads the parsers), so a worker that finished cleanly is kept for the next file; one that
 * timed out, ran out of memory or crashed is thrown away.
 */
export class ParserPool {
  private readonly idle: Worker[] = [];

  constructor(
    private readonly limits: ParseLimits = DEFAULT_PARSE_LIMITS,
    /** Workers kept warm between files. */
    private readonly maxIdle = 2,
  ) {}

  /**
   * Throws PermanentIngestError when the file itself is the problem: it can't be parsed,
   * it takes too long, or it needs too much memory. Any other failure (the worker couldn't
   * start, it crashed) is a plain Error, which the ingest worker retries.
   */
  parse(mimeType: string, data: Buffer): Promise<ParsedDocument> {
    // Copy into a buffer of its own: `data` may be a view into a shared pool, which can't be transferred.
    const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    const worker = this.idle.pop() ?? this.spawn();
    worker.ref();

    return new Promise<ParsedDocument>((resolve, reject) => {
      const timer = setTimeout(() => {
        finish(false);
        reject(new PermanentIngestError(TOO_SLOW));
      }, this.limits.timeoutMs);

      const onMessage = (reply: ParseReply) => {
        finish(true);
        if (reply.ok) resolve(reply.doc);
        else reject(new PermanentIngestError(reply.message ?? UNREADABLE));
      };
      const onError = (err: NodeJS.ErrnoException) => {
        finish(false);
        reject(
          err.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? new PermanentIngestError(TOO_BIG)
            : new Error('parse worker failed', { cause: err }),
        );
      };
      const onExit = (code: number) => {
        finish(false);
        reject(new Error(`parse worker exited (code ${code}) without a result`));
      };

      const finish = (reusable: boolean) => {
        clearTimeout(timer);
        worker.off('message', onMessage).off('error', onError).off('exit', onExit);
        if (reusable && this.idle.length < this.maxIdle) {
          worker.unref(); // an idle worker mustn't keep the process alive
          this.idle.push(worker);
        } else {
          void worker.terminate();
        }
      };

      worker.on('message', onMessage).on('error', onError).on('exit', onExit);
      worker.postMessage({ mimeType, data: bytes } satisfies ParseRequest, [bytes]);
    });
  }

  /** Stops the idle workers. Workers busy with a file stop once it's done. */
  async close(): Promise<void> {
    await Promise.all(this.idle.splice(0).map((w) => w.terminate()));
  }

  private spawn(): Worker {
    const worker = new Worker(workerEntry(), {
      resourceLimits: { maxOldGenerationSizeMb: this.limits.maxHeapMb },
      stdout: false,
      stderr: false,
    });
    // An idle worker that dies (it shouldn't) just leaves the pool.
    worker.on('exit', () => {
      const i = this.idle.indexOf(worker);
      if (i >= 0) this.idle.splice(i, 1);
    });
    return worker;
  }
}

const shared = new ParserPool();

/** Parses a file on the process-wide pool. See `ParserPool.parse`. */
export const parseInWorker = (mimeType: string, data: Buffer) => shared.parse(mimeType, data);
