'use client';

import type { CitationInfo } from '@virallens/shared';
import { useEffect, useRef } from 'react';
import { fileUrl } from '@/lib/api';
import { Badge } from '@/components/ui';
import { Snippet } from './snippet';

/** Side panel with the exact passage a citation points to. */
export function CitationPanel({
  citation,
  passage = false,
  onClose,
}: {
  citation: CitationInfo;
  /** A passage shown in place of an unverified answer, rather than a cited source. */
  passage?: boolean;
  onClose: () => void;
}) {
  const label = passage ? `Passage ${citation.n}` : `Source ${citation.n}`;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [citation, onClose]);

  const where = [citation.page != null ? `Page ${citation.page}` : null, citation.section].filter(
    Boolean,
  );

  return (
    <aside
      aria-label={label}
      className="flex h-full flex-col border-l border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex items-start justify-between gap-3 border-b border-zinc-200 p-4 dark:border-zinc-800">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-semibold tracking-wide text-indigo-600 uppercase dark:text-indigo-400">
            {label}
          </p>
          <h2 className="truncate font-medium" title={citation.title}>
            {citation.title}
          </h2>
          <div className="flex flex-wrap gap-1.5">
            <Badge>v{citation.versionNo}</Badge>
            {citation.deleted && <Badge tone="red">Document deleted</Badge>}
            {citation.superseded && <Badge tone="amber">Older version</Badge>}
          </div>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close source"
          className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className="size-5" aria-hidden="true">
            <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
          </svg>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        {citation.superseded && (
          <p className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
            {passage ? 'This passage' : 'This answer'} came from version {citation.versionNo}. The
            document has been updated since, so ask again to get an answer from the current version.
          </p>
        )}
        {citation.deleted ? (
          <p className="rounded-lg bg-zinc-100 p-3 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
            This document was deleted, and the quoted passage was removed with it.
          </p>
        ) : (
          <>
            {where.length > 0 && <p className="text-xs text-zinc-500">{where.join(' · ')}</p>}
            {citation.quotes.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold text-zinc-500">
                  Quoted in the answer, checked word for word against the source
                </h3>
                <ul className="space-y-2">
                  {citation.quotes.map((q) => (
                    <li
                      key={q}
                      className="rounded-md bg-indigo-50 px-3 py-2 text-zinc-900 dark:bg-indigo-950/50 dark:text-zinc-100"
                    >
                      “{q}”
                    </li>
                  ))}
                </ul>
                <h3 className="pt-2 text-xs font-semibold text-zinc-500">Full passage</h3>
              </section>
            )}
            <blockquote className="border-l-2 border-indigo-300 pl-3 text-zinc-800 dark:border-indigo-700 dark:text-zinc-200">
              <Snippet text={citation.snippet ?? ''} />
            </blockquote>
            <a
              href={fileUrl(citation.versionId, citation.page)}
              target="_blank"
              rel="noopener"
              className="inline-block text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Open the file{citation.page != null ? ` at page ${citation.page}` : ''} ↗
            </a>
          </>
        )}
      </div>
    </aside>
  );
}
