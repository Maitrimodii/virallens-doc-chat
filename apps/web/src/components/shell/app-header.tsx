'use client';

import { ChevronDown, Files, LogOut, MessagesSquare } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Spinner, cx } from '@/components/ui';
import { Logo } from './logo';
import { useUser } from './user-context';

const NAV = [
  { href: '/documents', label: 'Documents', icon: Files },
  { href: '/chat', label: 'Chat', icon: MessagesSquare },
];

export function AppHeader() {
  return (
    <header className="relative z-20 flex h-14 shrink-0 items-center gap-6 border-b border-line bg-surface px-3 sm:px-5">
      <Link
        href="/documents"
        aria-label="Doc Chat home"
        className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
      >
        <Logo />
      </Link>
      <MainNav />
      <div className="ml-auto">
        <UserMenu />
      </div>
    </header>
  );
}

function MainNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex h-full items-stretch gap-1">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'relative flex items-center gap-2 px-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-500 sm:px-3',
              active ? 'text-ink' : 'text-muted hover:text-ink',
            )}
          >
            <Icon
              className={cx('size-4', active && 'text-indigo-600 dark:text-indigo-400')}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{label}</span>
            <span
              aria-hidden="true"
              className={cx(
                'absolute inset-x-2 -bottom-px h-0.5 rounded-full transition-colors',
                active ? 'bg-indigo-600 dark:bg-indigo-400' : 'bg-transparent',
              )}
            />
          </Link>
        );
      })}
    </nav>
  );
}

function UserMenu() {
  const user = useUser();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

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

  const initial = user.email.trim().charAt(0).toUpperCase() || '?';

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Account"
        className="flex items-center gap-1.5 rounded-full p-0.5 pr-1.5 text-muted transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
          {initial}
        </span>
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 mt-2 w-64 overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
        >
          <div className="border-b border-line px-3.5 py-3">
            <p className="text-xs text-muted">Signed in as</p>
            <p className="truncate text-sm font-medium" title={user.email}>
              {user.email}
            </p>
          </div>
          <div className="p-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => void logout()}
              disabled={busy}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-ink hover:bg-subtle disabled:opacity-60"
            >
              {busy ? (
                <Spinner className="size-4" />
              ) : (
                <LogOut className="size-4 text-muted" aria-hidden="true" />
              )}
              Sign out
            </button>
            {failed && (
              <p role="alert" className="px-2.5 pt-1 pb-2 text-xs text-red-600 dark:text-red-400">
                Couldn&apos;t sign out. Try again.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
