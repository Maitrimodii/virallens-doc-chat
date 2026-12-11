'use client';

import { MAX_SCOPE_DOCUMENTS } from '@virallens/shared';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Files } from 'lucide-react';
import { cx } from '@/components/ui';
import { useChat } from './chat-context';

/** Choose which documents a chat searches: all of them (null) or a subset. */
export function ScopePicker({
  value,
  onChange,
  disabled,
}: {
  value: string[] | null;
  onChange: (ids: string[] | null) => void;
  disabled?: boolean;
}) {
  const { documents } = useChat();
  const [open, setOpen] = useState(false);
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

  // Searchable documents, plus anything already selected (so it can be unticked).
  const options = (documents ?? []).filter((d) => d.currentVersion || value?.includes(d.id));
  const label =
    value === null
      ? 'All documents'
      : value.length === 0
        ? 'No documents (all deleted)'
        : value.length === 1
          ? (documents?.find((d) => d.id === value[0])?.title ?? '1 document')
          : `${value.length} documents`;

  function toggle(id: string) {
    const current = value ?? [];
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    onChange(next.length === 0 ? null : next.slice(0, MAX_SCOPE_DOCUMENTS));
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Documents to search: ${label}`}
        className="inline-flex h-7 max-w-64 items-center gap-1.5 rounded-lg px-2 text-xs text-muted transition-colors hover:bg-subtle hover:text-ink disabled:opacity-60"
      >
        <Files className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate font-medium">{label}</span>
        <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-72 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className={cx(
              'flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-subtle',
              value === null && 'font-medium text-indigo-700 dark:text-indigo-300',
            )}
          >
            All documents
            {value === null && <Check className="size-4" aria-hidden="true" />}
          </button>
          <div className="my-1 border-t border-line" />
          <p className="px-2 pt-1 pb-0.5 text-[11px] font-semibold tracking-wide text-muted uppercase">
            Or only these
          </p>
          {documents === null && <p className="px-2 py-1.5 text-sm text-muted">Loading…</p>}
          {documents && options.length === 0 && (
            <p className="px-2 py-1.5 text-sm text-muted">No ready documents yet.</p>
          )}
          <ul className="max-h-60 overflow-y-auto">
            {options.map((d) => (
              <li key={d.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-subtle">
                  <input
                    type="checkbox"
                    checked={value?.includes(d.id) ?? false}
                    onChange={() => toggle(d.id)}
                    className="accent-indigo-600"
                  />
                  <span className="truncate" title={d.title}>
                    {d.title}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
