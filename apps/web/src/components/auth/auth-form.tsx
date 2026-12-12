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
  'mt-1.5 block h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm shadow-xs outline-none transition-colors placeholder:text-muted/70 focus:border-indigo-500 focus:ring-3 focus:ring-indigo-500/15';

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
      // replace(), not assign(): Back must not return to the sign-in form.
      setPassword('');
      window.location.replace(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const other = isSignup ? '/login' : '/signup';
  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {isSignup ? 'Create your account' : 'Welcome back'}
        </h1>
        <p className="text-sm text-muted">
          {isSignup
            ? 'Upload documents and ask questions about them.'
            : 'Sign in to your documents and chats.'}
        </p>
      </div>
      <label className="block text-sm font-medium">
        Email
        <input
          type="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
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
          <span className="mt-1.5 block text-xs font-normal text-muted">
            At least 8 characters.
          </span>
        )}
      </label>
      {error && <Alert>{error}</Alert>}
      <Button type="submit" busy={busy} className="h-10 w-full">
        {isSignup ? 'Create account' : 'Sign in'}
      </Button>
      <p className="text-center text-sm text-muted">
        {isSignup ? 'Already have an account?' : "Don't have an account?"}{' '}
        <Link
          href={next === '/documents' ? other : `${other}?next=${encodeURIComponent(next)}`}
          className="font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
        >
          {isSignup ? 'Sign in' : 'Create one'}
        </Link>
      </p>
    </form>
  );
}
