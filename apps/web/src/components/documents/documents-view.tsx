'use client';

import type { DocumentSummary } from '@virallens/shared';
import { Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Alert, Button, Spinner } from '@/components/ui';
import { DocumentCard } from './document-card';
import { isProcessing } from './status';
import { UploadZone } from './upload-zone';

const POLL_MS = 2000;

/** The filter box appears once the list is long enough to need one. */
const FILTER_FROM = 6;

export function DocumentsView() {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.get<{ documents: DocumentSummary[] }>('/documents').then(
        ({ documents }) => {
          setDocs(documents);
          setError(null);
        },
        (err: Error) => setError(err.message),
      ),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Poll only while something is still processing.
  const busy = docs?.some((d) => isProcessing(d.latestVersion)) ?? false;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [busy, load]);

  const ready = docs?.filter((d) => d.currentVersion).length ?? 0;
  const needle = filter.trim().toLowerCase();
  const shown = needle ? docs?.filter((d) => d.title.toLowerCase().includes(needle)) : docs;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
          <p className="mt-1 text-sm text-muted">
            Only you can see these. Answers always come from the current version of each document.
          </p>
        </div>

        <UploadZone onUploaded={() => void load()} />

        {error && (
          <Alert>
            <span className="flex flex-wrap items-center justify-between gap-2">
              {error}
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                Retry
              </Button>
            </span>
          </Alert>
        )}

        {docs === null && !error && (
          <div className="flex justify-center py-10 text-muted">
            <Spinner />
          </div>
        )}

        {docs?.length === 0 && (
          <p className="py-6 text-center text-sm text-muted">
            No documents yet. Upload one to start asking questions.
          </p>
        )}

        {docs && docs.length > 0 && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-medium text-ink">
                {docs.length} document{docs.length === 1 ? '' : 's'}
                <span className="font-normal text-muted"> · {ready} ready to search</span>
              </h2>
              {docs.length >= FILTER_FROM && (
                <label className="relative block w-full sm:w-64">
                  <span className="sr-only">Filter documents</span>
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter by name"
                    className="h-8 w-full rounded-lg border border-line-strong bg-surface pr-3 pl-8 text-sm outline-none placeholder:text-muted focus:border-indigo-500 focus:ring-3 focus:ring-indigo-500/15"
                  />
                </label>
              )}
            </div>
            {shown && shown.length > 0 ? (
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                {shown.map((d) => (
                  <DocumentCard key={d.id} doc={d} onChanged={() => void load()} />
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed border-line-strong py-8 text-center text-sm text-muted">
                No documents match “{filter.trim()}”.
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
