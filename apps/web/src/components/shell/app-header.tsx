'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { cx } from '@/components/ui';
import { useUser } from './user-context';

const NAV = [
  { href: '/documents', label: 'Documents' },
  { href: '/chat', label: 'Chat' },
];

export function UserMenu() {
  const user = useUser();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function logout() {
    setBusy(true);
    setFailed(false);
    try {
      await api.post('/auth/logout');
    } catch {
      // The session is still valid: say so rather than pretend the user is signed out.
      setFailed(true);
      setBusy(false);
      return;
    }
    // A full page load drops every page Cache Components kept mounted, so nothing of this
    // user's documents or chats stays in memory for whoever signs in next.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full load on purpose
    window.location.assign('/login');
  }

  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="hidden max-w-48 truncate text-zinc-500 sm:inline" title={user.email}>
        {user.email}
      </span>
      {failed && (
        <span role="alert" className="text-red-600 dark:text-red-400">
          Couldn&apos;t sign out. Try again.
        </span>
      )}
      <button
        type="button"
        onClick={logout}
        disabled={busy}
        className="rounded-md px-2 py-1 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      >
        Sign out
      </button>
    </div>
  );
}

export function MainNav() {
  const pathname = usePathname();
  return (
    <nav className="flex items-center gap-1">
      {NAV.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              active
                ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
