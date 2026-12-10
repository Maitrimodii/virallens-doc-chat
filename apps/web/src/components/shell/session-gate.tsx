import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getSessionUser } from '@/lib/session';
import { UserProvider } from './user-context';

/**
 * Server-side gate for the signed-in app: no valid session, no page. The API enforces
 * ownership on every request regardless; this just avoids flashing an empty app.
 */
export async function SessionGate({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  return <UserProvider user={user}>{children}</UserProvider>;
}
