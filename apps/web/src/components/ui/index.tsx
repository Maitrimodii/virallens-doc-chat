'use client';

import { CircleExclamationPoint, TriangleExclamationPoint } from 'lucide-react';
import {
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { cx } from '@/lib/cx';

export { cx };

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-indigo-600 text-white shadow-xs hover:bg-indigo-500 disabled:bg-indigo-600/50 dark:disabled:bg-indigo-600/40',
  secondary:
    'border border-line-strong bg-surface text-ink shadow-xs hover:bg-subtle disabled:opacity-60',
  ghost: 'text-muted hover:bg-subtle hover:text-ink disabled:opacity-60',
  danger: 'bg-red-600 text-white shadow-xs hover:bg-red-500 disabled:bg-red-600/50',
};

export function Button({
  variant = 'primary',
  size = 'md',
  busy = false,
  className,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: 'sm' | 'md';
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed',
        FOCUS,
        size === 'sm' ? 'h-8 px-2.5 text-[13px]' : 'h-9 px-4 text-sm',
        VARIANTS[variant],
        className,
      )}
    >
      {busy && <Spinner className="size-4" />}
      {children}
    </button>
  );
}

/** A square, icon-only button. `label` is required: it's the accessible name and the tooltip. */
export function IconButton({
  label,
  tone = 'neutral',
  className,
  children,
  ...props
}: ComponentProps<'button'> & { label: string; tone?: 'neutral' | 'danger' }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={cx(
        'inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        FOCUS,
        tone === 'danger'
          ? 'hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400'
          : 'hover:bg-subtle hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cx('animate-spin', className ?? 'size-5')}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
      <path
        d="M22 12a10 10 0 0 0-10-10"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export type Tone = 'neutral' | 'green' | 'amber' | 'red' | 'blue' | 'indigo';
const TONES: Record<Tone, string> = {
  neutral: 'bg-subtle text-muted ring-line',
  green:
    'bg-emerald-50 text-emerald-700 ring-emerald-600/15 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-400/20',
  amber:
    'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-400/20',
  red: 'bg-red-50 text-red-700 ring-red-600/15 dark:bg-red-950/60 dark:text-red-300 dark:ring-red-400/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/15 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-400/20',
  indigo:
    'bg-indigo-50 text-indigo-700 ring-indigo-600/15 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-400/20',
};
const DOTS: Record<Tone, string> = {
  neutral: 'bg-zinc-400',
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  blue: 'bg-sky-500',
  indigo: 'bg-indigo-500',
};

export function Badge({
  tone = 'neutral',
  dot = false,
  children,
}: {
  tone?: Tone;
  /** A small coloured dot before the text, for statuses. */
  dot?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset',
        TONES[tone],
      )}
    >
      {dot && <span aria-hidden="true" className={cx('size-1.5 rounded-full', DOTS[tone])} />}
      {children}
    </span>
  );
}

export function Alert({ children, tone = 'red' }: { children: ReactNode; tone?: 'red' | 'amber' }) {
  const Icon = tone === 'red' ? CircleExclamationPoint : TriangleExclamationPoint;
  return (
    <div
      role="alert"
      className={cx(
        'flex items-start gap-2 rounded-lg border px-3 py-2 text-sm',
        tone === 'red'
          ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
          : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200',
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A modal confirmation built on <dialog>, so focus trapping and Escape come for free. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex gap-4 p-5">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
          <TriangleExclamationPoint className="size-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-2">
          <h2 className="text-base font-semibold">{title}</h2>
          <div className="text-sm text-muted">{children}</div>
          {error && <Alert>{error}</Alert>}
        </div>
      </div>
      <div className="flex justify-end gap-2 rounded-b-xl border-t border-line bg-subtle/60 px-5 py-3">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onConfirm} busy={busy}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
