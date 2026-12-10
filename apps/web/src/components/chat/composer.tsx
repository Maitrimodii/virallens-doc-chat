'use client';

import { MAX_QUESTION_LENGTH } from '@virallens/shared';
import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui';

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

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-zinc-300 bg-white p-2 shadow-xs focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-900"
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
        className="block w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-zinc-400"
      />
      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex min-w-0 items-center gap-2">{footer}</div>
        <div className="flex items-center gap-2">
          {value.length > MAX_QUESTION_LENGTH * 0.8 && (
            <span className={`text-xs ${tooLong ? 'text-red-600' : 'text-zinc-400'}`}>
              {value.length}/{MAX_QUESTION_LENGTH}
            </span>
          )}
          <Button type="submit" size="sm" busy={busy} disabled={!text || tooLong}>
            Ask
          </Button>
        </div>
      </div>
    </form>
  );
}
