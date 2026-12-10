import { z } from 'zod';

/** Shared request/response contracts between the web app and the API. */

export const credentialsSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase().trim()),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export const versionStatusSchema = z.enum(['queued', 'parsing', 'embedding', 'ready', 'failed']);
export type VersionStatus = z.infer<typeof versionStatusSchema>;

export const SUPPORTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md'] as const;

export const healthSchema = z.object({
  status: z.literal('ok'),
  db: z.enum(['up', 'down']),
});
export type Health = z.infer<typeof healthSchema>;

export const MAX_TITLE_LENGTH = 200;
