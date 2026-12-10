import type { Request } from 'express';
import { z } from 'zod';
import { notFound } from './errors.js';

const uuid = z.uuid();

/** Any malformed id is simply "not found": the same answer as someone else's id. */
export function idParam(req: Request, name: string): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw notFound();
  return parsed.data;
}
