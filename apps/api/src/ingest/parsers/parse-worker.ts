/**
 * Worker-thread entry: parses files posted to it, one at a time, and posts each result back.
 * Started by `ParserPool` (in-worker.ts), never imported directly.
 */
import { parentPort } from 'node:worker_threads';
import { PermanentIngestError } from '../blocks.js';
import { parseDocument } from './index.js';
import type { ParseReply, ParseRequest } from './in-worker.js';

const port = parentPort!;

port.on('message', async ({ mimeType, data }: ParseRequest) => {
  let reply: ParseReply;
  try {
    reply = { ok: true, doc: await parseDocument(mimeType, Buffer.from(data)) };
  } catch (err) {
    // Only a PermanentIngestError's message is meant for users; anything else gets a generic one.
    reply = { ok: false, message: err instanceof PermanentIngestError ? err.message : null };
  }
  port.postMessage(reply);
});
