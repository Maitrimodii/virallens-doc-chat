'use client';

import { Eye, EyeOff } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { Alert, Button } from '@/components/ui';

/** Only same-site paths: "/chat/1" is fine, "//evil.com" or "https://…" is not. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
    ? next
    : '/documents';
}

const inputClass =
  'block h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm shadow-xs outline-none transition-colors placeholder:text-muted/70 focus:border-indigo-500 focus:ring-3 focus:ring-indigo-500/15';

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const next = safeNext(useSearchParams().get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const passwordId = useId();
  const hintId = useId();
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
      setShowPassword(false);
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
          className={`${inputClass} mt-1.5`}
        />
      </label>
      {/* Not wrapped in its label like Email: the show/hide button would end up in the
          password field's accessible name. */}
      <div className="text-sm font-medium">
        <label htmlFor={passwordId}>Password</label>
        <div className="relative mt-1.5">
          <input
            id={passwordId}
            type={showPassword ? 'text' : 'password'}
            required
            minLength={isSignup ? 8 : undefined}
            autoComplete={isSignup ? 'new-password' : 'current-password'}
            aria-describedby={isSignup ? hintId : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={`${inputClass} pr-10`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword}
            title={showPassword ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-500"
          >
            {showPassword ? (
              <EyeOff className="size-4" aria-hidden="true" />
            ) : (
              <Eye className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
        {isSignup && (
          <span id={hintId} className="mt-1.5 block text-xs font-normal text-muted">
            At least 8 characters, and not a commonly used password.
          </span>
        )}
      </div>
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
