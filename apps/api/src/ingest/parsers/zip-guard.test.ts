import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { makeDocx } from '../../test/fixtures.js';
import { PermanentIngestError } from '../blocks.js';
import { parseDocx } from './docx.js';
import { assertUnzippedSizeWithin } from './zip-guard.js';

const MB = 1024 * 1024;

async function zipOf(files: Record<string, string | Buffer>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, data] of Object.entries(files)) zip.file(name, data);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Rewrites every central-directory entry to claim an uncompressed size of 10 bytes. */
function lieAboutSizes(zip: Buffer): Buffer {
  const out = Buffer.from(zip);
  for (let i = 0; i + 4 <= out.length; i++)
    if (out.readUInt32LE(i) === 0x02014b50) out.writeUInt32LE(10, i + 24);
  return out;
}

describe('assertUnzippedSizeWithin', () => {
  it('accepts a real document', async () => {
    const docx = await makeDocx([{ heading: 'Notes' }, 'Hello.', { table: [['a', 'b']] }]);
    expect(() => assertUnzippedSizeWithin(docx)).not.toThrow();
  });

  it('rejects an archive that inflates past the limit', async () => {
    const bomb = await zipOf({ 'word/document.xml': Buffer.alloc(5 * MB) });
    expect(bomb.length).toBeLessThan(50_000); // tiny on disk
    expect(() => assertUnzippedSizeWithin(bomb, MB)).toThrow(/expands to far more data/);
  });

  it('counts the bytes actually inflated, not the sizes the zip declares', async () => {
    const bomb = lieAboutSizes(await zipOf({ 'word/document.xml': Buffer.alloc(5 * MB) }));
    expect(() => assertUnzippedSizeWithin(bomb, MB)).toThrow(/expands to far more data/);
  });

  it('adds up every entry', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 4 }, (_, i) => [`word/media/${i}.bin`, Buffer.alloc(400_000)]),
    );
    await expect(zipOf(files).then((z) => assertUnzippedSizeWithin(z, MB))).rejects.toThrow(
      /expands to far more data/,
    );
  });

  it('rejects something that is not a zip', () => {
    expect(() => assertUnzippedSizeWithin(Buffer.from('not a zip at all, just text'))).toThrow(
      /couldn't be read/,
    );
  });

  it('parseDocx refuses a bomb with a plain-language error', async () => {
    const bomb = await zipOf({ 'word/document.xml': Buffer.alloc(201 * MB) });
    await expect(parseDocx(bomb)).rejects.toBeInstanceOf(PermanentIngestError);
  });
});
