/** Tests run against a dedicated database on the docker `db` service, never the dev database. */
export const ADMIN_DATABASE_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://doc_chat:doc_chat@localhost:5432/doc_chat';
export const TEST_DATABASE_NAME = 'doc_chat_test';

export function testDatabaseUrl(): string {
  const url = new URL(ADMIN_DATABASE_URL);
  url.pathname = `/${TEST_DATABASE_NAME}`;
  return url.toString();
}
