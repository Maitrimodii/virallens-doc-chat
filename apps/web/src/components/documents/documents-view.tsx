'use client';

import type { DocumentSummary } from '@virallens/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Alert, Button, Spinner } from '@/components/ui';
import { DocumentCard } from './document-card';
import { isProcessing } from './status';
import { UploadZone } from './upload-zone';

const POLL_MS = 2000;

export function DocumentsView() {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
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

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Your documents</h1>
            <p className="mt-1 text-sm text-zinc-500">
              Only you can see these. Answers come from the current version of each document.
            </p>
          </div>
        </div>

        <UploadZone onUploaded={() => void load()} />

        {error && (
          <Alert>
            {error}{' '}
            <Button variant="ghost" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </Alert>
        )}

        {docs === null && !error && (
          <div className="flex justify-center py-10 text-zinc-400">
            <Spinner />
          </div>
        )}

        {docs?.length === 0 && (
          <p className="py-10 text-center text-sm text-zinc-500">
            No documents yet. Upload one above to start asking questions.
          </p>
        )}

        {docs && docs.length > 0 && (
          <ul className="space-y-3">
            {docs.map((d) => (
              <DocumentCard key={d.id} doc={d} onChanged={() => void load()} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
