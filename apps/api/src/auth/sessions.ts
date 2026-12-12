import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lte } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { sessions, users } from '../db/schema.js';

export const SESSION_COOKIE = 'sid';
const DAY_MS = 24 * 60 * 60 * 1000;
/** A session never outlives this, however active it is (also the cookie's max age). */
export const SESSION_TTL_MS = 30 * DAY_MS;
/** A session not used for this long expires. Each use pushes the expiry back. */
export const SESSION_IDLE_MS = 7 * DAY_MS;
/** Extend at most this often, so a busy session doesn't write to the database on every request. */
const EXTEND_EVERY_MS = 60 * 60 * 1000;

/** When a session expires if it's used now: idle limit from now, capped by its absolute limit. */
function nextExpiry(createdAt: Date, now: number): Date {
  return new Date(Math.min(createdAt.getTime() + SESSION_TTL_MS, now + SESSION_IDLE_MS));
}

export interface SessionUser {
  id: string;
  email: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Creates a session and returns the raw token (only ever sent to the client in a cookie). */
export async function createSession(
  db: Database,
  userId: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const createdAt = new Date();
  const expiresAt = nextExpiry(createdAt, createdAt.getTime());
  await db.insert(sessions).values({ id: hashToken(token), userId, createdAt, expiresAt });
  return { token, expiresAt };
}

/** The session's user, or null if the token is unknown or expired. A valid session is extended. */
export async function findSessionUser(db: Database, token: string): Promise<SessionUser | null> {
  const id = hashToken(token);
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      createdAt: sessions.createdAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  const next = nextExpiry(row.createdAt, Date.now());
  if (next.getTime() - row.expiresAt.getTime() > EXTEND_EVERY_MS) {
    await db.update(sessions).set({ expiresAt: next }).where(eq(sessions.id, id));
  }
  return { id: row.id, email: row.email };
}

export async function deleteSession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, hashToken(token)));
}

export async function deleteExpiredSessions(db: Database): Promise<void> {
  await db.delete(sessions).where(lte(sessions.expiresAt, new Date()));
}
