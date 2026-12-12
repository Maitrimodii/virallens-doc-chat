import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/session';

/**
 * Sends a signed-in user from /login or /signup to the app. Reads cookies, so it must sit
 * behind a <Suspense> boundary. If the session can't be checked (API down), the form is
 * shown as usual: signing in will report the problem.
 */
export async function RedirectIfSignedIn() {
  const user = await getSessionUser().catch(() => null);
  if (user) redirect('/documents');
  return null;
}
