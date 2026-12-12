import 'server-only';
import { cookies } from 'next/headers';
import { apiBase, withProxySecret } from './upstream';

export interface SessionUser {
  id: string;
  email: string;
}

/**
 * The signed-in user, checked against the API (sessions live in Postgres, so a logout
 * or expiry takes effect immediately). Null when there is no valid session.
 * Reads cookies, so callers must sit behind a <Suspense> boundary.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const sid = (await cookies()).get('sid')?.value;
  if (!sid) return null;
  const res = await fetch(`${apiBase()}/auth/me`, {
    headers: withProxySecret(new Headers({ cookie: `sid=${encodeURIComponent(sid)}` })),
    cache: 'no-store',
    // A hung API must not hang every page load: fail, and let app/error.tsx offer a retry.
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`session check failed: ${res.status}`);
  const { user } = (await res.json()) as { user: SessionUser };
  return user;
}
