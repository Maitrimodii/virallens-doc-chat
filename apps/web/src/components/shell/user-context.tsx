'use client';

import { createContext, use, type ReactNode } from 'react';
import type { SessionUser } from '@/lib/session';

const UserContext = createContext<SessionUser | null>(null);

export function UserProvider({ user, children }: { user: SessionUser; children: ReactNode }) {
  return <UserContext value={user}>{children}</UserContext>;
}

export function useUser(): SessionUser {
  const user = use(UserContext);
  if (!user) throw new Error('useUser must be used inside the signed-in app');
  return user;
}
