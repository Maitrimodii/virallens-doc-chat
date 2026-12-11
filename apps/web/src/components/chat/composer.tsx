'use client';

import { MAX_QUESTION_LENGTH } from '@virallens/shared';
import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { ArrowUp } from 'lucide-react';
import { Spinner, cx } from '@/components/ui';

/** Question box: Enter sends, Shift+Enter adds a line. */
export function Composer({
  value,
  onChange,
  onSubmit,
  busy,
  footer,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (text: string) => void;
  busy: boolean;
  footer?: ReactNode;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const text = value.trim();
  const tooLong = value.length > MAX_QUESTION_LENGTH;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!text || busy || tooLong) return;
    onSubmit(text);
  }

  const canSend = !!text && !busy && !tooLong;

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-line-strong bg-surface p-2 shadow-sm transition-shadow focus-within:border-indigo-400 focus-within:ring-3 focus-within:ring-indigo-500/15 dark:focus-within:border-indigo-600"
    >
      <textarea
        ref={ref}
        rows={1}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Ask a question about your documents…"
        aria-label="Your question"
        className="block w-full resize-none bg-transparent px-2 py-2 text-sm outline-none placeholder:text-muted"
      />
      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex min-w-0 items-center gap-2">{footer}</div>
        <div className="flex items-center gap-2">
          {value.length > MAX_QUESTION_LENGTH * 0.8 && (
            <span className={cx('text-xs', tooLong ? 'text-red-600' : 'text-muted')}>
              {value.length}/{MAX_QUESTION_LENGTH}
            </span>
          )}
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send question"
            title="Send (Enter)"
            className="flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs transition-colors hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:bg-subtle disabled:text-muted disabled:shadow-none"
          >
            {busy ? (
              <Spinner className="size-4" />
            ) : (
              <ArrowUp className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
