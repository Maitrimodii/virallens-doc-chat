import { afterEach, describe, expect, it } from 'vitest';
import { makePdf, makeReportPdf } from '../../test/fixtures.js';
import { PermanentIngestError } from '../blocks.js';
import { DEFAULT_PARSE_LIMITS, ParserPool, TOO_BIG, TOO_SLOW } from './in-worker.js';

const pools: ParserPool[] = [];
function pool(limits = DEFAULT_PARSE_LIMITS, maxIdle = 2) {
  const p = new ParserPool(limits, maxIdle);
  pools.push(p);
  return p;
}
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
});

async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected the parse to fail');
}

describe('ParserPool', () => {
  it('parses each supported format on a worker thread', async () => {
    const p = pool();
    const pdf = await p.parse('application/pdf', makePdf('Hello from a tiny PDF document'));
    expect(pdf.pageCount).toBe(1);
    expect(pdf.blocks[0]).toMatchObject({ text: 'Hello from a tiny PDF document' });

    const md = await p.parse('text/markdown', Buffer.from('# Title\n\nBody text'));
    expect(md.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph']);
  });

  it('accepts a buffer that is a view into a larger one', async () => {
    const backing = Buffer.from('xxxxhello worldyyyy');
    const doc = await pool().parse('text/plain', backing.subarray(4, 15));
    expect(doc.blocks[0]).toMatchObject({ text: 'hello world' });
  });

  it("rejects a file the parsers can't read, with the parser's plain-language message", async () => {
    const p = pool();
    const unsupported = await failure(p.parse('image/png', Buffer.from('x')));
    expect(unsupported).toBeInstanceOf(PermanentIngestError);
    expect(unsupported.message).toBe('This file type is not supported.');

    const damaged = await failure(p.parse('application/pdf', Buffer.from('not a pdf at all')));
    expect(damaged).toBeInstanceOf(PermanentIngestError);
    expect(damaged.message).toMatch(/couldn't be read/);

  });

  it('reuses a worker after a clean parse, and still works after a failed one', async () => {
    const p = pool();
    await p.parse('text/plain', Buffer.from('warm up'));
    const started = performance.now();
    await p.parse('text/plain', Buffer.from('second file'));
    expect(performance.now() - started).toBeLessThan(200); // no new worker to start

    await failure(p.parse('application/pdf', Buffer.from('broken')));
    const doc = await p.parse('text/plain', Buffer.from('after a failure'));
    expect(doc.blocks[0]).toMatchObject({ text: 'after a failure' });
  });

  it('stops a parse that takes too long and rejects the file', async () => {
    const p = pool({ ...DEFAULT_PARSE_LIMITS, timeoutMs: 1 });
    const err = await failure(p.parse('application/pdf', makePdf('slow enough')));
    expect(err).toBeInstanceOf(PermanentIngestError);
    expect(err.message).toBe(TOO_SLOW);
  });

  it('rejects a file whose parse runs out of memory, without harming the API process', async () => {
    const p = pool({ timeoutMs: 30_000, maxHeapMb: 4 });
    const err = await failure(p.parse('application/pdf', makePdf('needs more than 4 MB')));
    expect(err).toBeInstanceOf(PermanentIngestError);
    expect(err.message).toBe(TOO_BIG);
  });

  it('keeps the event loop free while a large PDF is parsed', async () => {
    const paragraph =
      'Payments are due on the first business day of each month and must be made by bank transfer. ';
    const pdf = await makeReportPdf(
      Array.from({ length: 400 }, (_, i) => ({
        kind: 'paragraph' as const,
        text: `${i}. ${paragraph.repeat(4)}`,
      })),
    );
    const p = pool();
    await p.parse('text/plain', Buffer.from('warm up')); // measure the parse, not the start-up

    let last = performance.now();
    let longestGap = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
    }, 5);
    const started = performance.now();
    const doc = await p.parse('application/pdf', pdf);
    const took = performance.now() - started;
    clearInterval(tick);

    expect(doc.pageCount).toBeGreaterThan(10);
    expect(longestGap).toBeLessThan(Math.max(100, took / 4));
  });
});
