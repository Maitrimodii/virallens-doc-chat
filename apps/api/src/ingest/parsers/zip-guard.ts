import { inflateRawSync } from 'node:zlib';
import { PermanentIngestError } from '../blocks.js';

/** Total bytes a DOCX may unpack to. Real documents are far smaller; images are most of it. */
export const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;

const TOO_BIG = () =>
  new PermanentIngestError(
    'This Word document expands to far more data than a document of its size should, so it was not processed.',
  );
const DAMAGED = () =>
  new PermanentIngestError(
    "This Word document couldn't be read. It may be damaged; try re-saving it as .docx.",
  );

/**
 * Rejects zip bombs before mammoth unpacks the file in memory. The sizes a zip declares can
 * lie, so each entry is actually inflated, with zlib stopping as soon as the running total
 * passes the limit. Costs one extra decompression of at most `limit` bytes.
 */
export function assertUnzippedSizeWithin(zip: Buffer, limit = MAX_UNZIPPED_BYTES): void {
  // End of central directory: 22 bytes plus a comment of up to 64 KiB, at the end.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw DAMAGED();
  const entries = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  // ZIP64 markers: no real Word document needs a 4 GB zip.
  if (entries === 0xffff || p === 0xffffffff) throw TOO_BIG();

  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) throw DAMAGED();
    const method = zip.readUInt16LE(p + 10);
    const compressedSize = zip.readUInt32LE(p + 20);
    const local = zip.readUInt32LE(p + 42);
    p += 46 + zip.readUInt16LE(p + 28) + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);

    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) throw DAMAGED();
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compressedSize);
    if (method === 0) {
      total += data.length;
    } else if (method === 8) {
      try {
        total += inflateRawSync(data, { maxOutputLength: Math.max(1, limit - total + 1) }).length;
      } catch (err) {
        if (err instanceof RangeError) throw TOO_BIG(); // output passed maxOutputLength
        throw DAMAGED();
      }
    } else {
      throw DAMAGED();
    }
    if (total > limit) throw TOO_BIG();
  }
}
