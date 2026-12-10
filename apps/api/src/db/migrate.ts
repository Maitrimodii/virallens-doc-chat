import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Database } from './client.js';

/**
 * Migrations live in apps/api/drizzle. In dev this file is src/db/migrate.ts; in
 * the bundled build everything sits in dist/index.js. Both resolve to the same folder.
 */
function migrationsFolder(): string {
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const fromSrc = path.resolve(here, '../../drizzle');
  const fromDist = path.resolve(here, '../drizzle');
  return here.endsWith(`${path.sep}db`) ? fromSrc : fromDist;
}

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: migrationsFolder() });
}
