'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { Alert, Button } from '@/components/ui';

/** Only same-site paths: "/chat/1" is fine, "//evil.com" or "https://…" is not. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
    ? next
    : '/documents';
}

const inputClass =
  'mt-1 block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm shadow-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-950';

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const next = safeNext(useSearchParams().get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isSignup = mode === 'signup';

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.post(isSignup ? '/auth/signup' : '/auth/login', { email, password });
      // A full page load, not a client navigation: Cache Components would keep this form
      // mounted (hidden) with the password in it, and show it again, still busy, on sign-out.
      setPassword('');
      window.location.assign(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const other = isSignup ? '/login' : '/signup';
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h1 className="text-lg font-semibold">{isSignup ? 'Create your account' : 'Sign in'}</h1>
      <label className="block text-sm font-medium">
        Email
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
      </label>
      <label className="block text-sm font-medium">
        Password
        <input
          type="password"
          required
          minLength={isSignup ? 8 : undefined}
          autoComplete={isSignup ? 'new-password' : 'current-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
        />
        {isSignup && (
          <span className="mt-1 block text-xs font-normal text-zinc-500">
            At least 8 characters.
          </span>
        )}
      </label>
      {error && <Alert>{error}</Alert>}
      <Button type="submit" busy={busy} className="w-full">
        {isSignup ? 'Create account' : 'Sign in'}
      </Button>
      <p className="text-center text-sm text-zinc-600 dark:text-zinc-400">
        {isSignup ? 'Already have an account?' : 'New here?'}{' '}
        <Link
          href={next === '/documents' ? other : `${other}?next=${encodeURIComponent(next)}`}
          className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          {isSignup ? 'Sign in' : 'Create an account'}
        </Link>
      </p>
    </form>
  );
}
