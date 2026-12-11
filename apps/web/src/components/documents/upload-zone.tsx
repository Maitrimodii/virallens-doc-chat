'use client';

import { SUPPORTED_EXTENSIONS } from '@virallens/shared';
import { useRef, useState, type DragEvent } from 'react';
import { api } from '@/lib/api';
import { CloudUpload } from 'lucide-react';
import { Alert, Spinner, cx } from '@/components/ui';

interface Pending {
  key: string;
  name: string;
  state: 'uploading' | 'error';
  error?: string;
}

export const ACCEPT = SUPPORTED_EXTENSIONS.join(',');

export function hasSupportedExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** Drag-and-drop or pick files. Each file is uploaded on its own and becomes a new document. */
export function UploadZone({ onUploaded }: { onUploaded: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);

  async function uploadAll(files: File[]) {
    const items = files.map((f, i) => ({ file: f, key: `${Date.now()}-${i}-${f.name}` }));
    setPending((p) => [
      ...p.filter((x) => x.state !== 'error'),
      ...items.map(({ file, key }) => ({ key, name: file.name, state: 'uploading' as const })),
    ]);
    // One at a time: keeps the server's ingestion queue in upload order.
    for (const { file, key } of items) {
      try {
        if (!hasSupportedExtension(file.name))
          throw new Error('Unsupported file type. Use PDF, DOCX, TXT or MD.');
        await api.upload('/documents', file);
        setPending((p) => p.filter((x) => x.key !== key));
        onUploaded();
      } catch (err) {
        setPending((p) =>
          p.map((x) =>
            x.key === key ? { ...x, state: 'error', error: (err as Error).message } : x,
          ),
        );
      }
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (files.length) void uploadAll(files);
  }

  return (
    <div className="space-y-2">
      <div
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cx(
          'flex cursor-pointer items-center gap-4 rounded-xl border border-dashed px-5 py-5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500',
          dragging
            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30'
            : 'border-line-strong bg-surface hover:border-indigo-300 hover:bg-indigo-50/40 dark:hover:border-indigo-800 dark:hover:bg-indigo-950/20',
        )}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400">
          <CloudUpload className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">
            Drop files here, or <span className="text-indigo-600 dark:text-indigo-400">browse</span>
          </p>
          <p className="text-xs text-muted">
            PDF, DOCX, TXT or Markdown. Scanned PDFs (images only) can&apos;t be read.
          </p>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) void uploadAll(files);
          }}
        />
      </div>
      {pending.map((p) =>
        p.state === 'uploading' ? (
          <div key={p.key} className="flex items-center gap-2 px-1 text-sm text-muted">
            <Spinner className="size-4" /> Uploading {p.name}…
          </div>
        ) : (
          <Alert key={p.key}>
            <span className="font-medium">{p.name}:</span> {p.error}
          </Alert>
        ),
      )}
    </div>
  );
}
