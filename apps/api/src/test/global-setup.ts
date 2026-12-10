import pg from 'pg';
import { createDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { ADMIN_DATABASE_URL, TEST_DATABASE_NAME, testDatabaseUrl } from './db-url.js';

/** Recreates the test database from scratch and applies all migrations, once per run. */
export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_DATABASE_URL });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(
      `Tests need Postgres at ${new URL(ADMIN_DATABASE_URL).host}. Start it with \`npm run db:up\`.\n${String(err)}`,
    );
  }
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DATABASE_NAME}`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: testDatabaseUrl() });
  await runMigrations(createDb(pool));
  await pool.end();
}
