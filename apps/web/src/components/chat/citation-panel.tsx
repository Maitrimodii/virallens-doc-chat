'use client';

import type { CitationInfo } from '@virallens/shared';
import { useEffect, useRef } from 'react';
import { fileUrl } from '@/lib/api';
import { ExternalLink, X } from 'lucide-react';
import { Badge, IconButton } from '@/components/ui';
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
    <aside aria-label={label} className="flex h-full flex-col border-l border-line bg-surface">
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5">
        <div className="min-w-0 space-y-1">
          <p className="text-[11px] font-semibold tracking-wide text-indigo-600 uppercase dark:text-indigo-400">
            {label}
          </p>
          <h2 className="truncate font-semibold" title={citation.title}>
            {citation.title}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge>v{citation.versionNo}</Badge>
            {where.length > 0 && <span className="text-xs text-muted">{where.join(' · ')}</span>}
            {citation.deleted && <Badge tone="red">Document deleted</Badge>}
            {citation.superseded && <Badge tone="amber">Older version</Badge>}
          </div>
        </div>
        <IconButton ref={closeRef} label="Close source" onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        {citation.superseded && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            {passage ? 'This passage' : 'This answer'} came from version {citation.versionNo}. The
            document has been updated since, so ask again to get an answer from the current version.
          </p>
        )}
        {citation.deleted ? (
          <p className="rounded-lg bg-subtle p-3 text-muted">
            This document was deleted, and the quoted passage was removed with it.
          </p>
        ) : (
          <>
            {citation.quotes.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-[11px] font-semibold tracking-wide text-muted uppercase">
                  Quoted in the answer · checked against the source
                </h3>
                <ul className="space-y-2">
                  {citation.quotes.map((q) => (
                    <li
                      key={q}
                      className="rounded-lg border-l-2 border-emerald-500 bg-emerald-50/60 px-3 py-2 text-ink dark:bg-emerald-950/30"
                    >
                      “{q}”
                    </li>
                  ))}
                </ul>
                <h3 className="pt-2 text-[11px] font-semibold tracking-wide text-muted uppercase">
                  Full passage
                </h3>
              </section>
            )}
            <blockquote className="rounded-lg border border-line bg-subtle/50 p-3 leading-relaxed text-ink">
              <Snippet text={citation.snippet ?? ''} />
            </blockquote>
            <a
              href={fileUrl(citation.versionId, citation.page)}
              target="_blank"
              rel="noopener"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 text-[13px] font-medium text-ink shadow-xs transition-colors hover:bg-subtle"
            >
              <ExternalLink className="size-3.5 text-muted" aria-hidden="true" />
              Open the file{citation.page != null ? ` at page ${citation.page}` : ''}
            </a>
          </>
        )}
      </div>
    </aside>
  );
}
