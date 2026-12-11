'use client';

import type { ConversationSummary, DocumentDetail, DocumentSummary } from '@virallens/shared';
import { useRouter } from 'next/navigation';
import { startTransition, useEffect, useRef, useState } from 'react';
import { api, fileUrl } from '@/lib/api';
import { formatBytes, formatDate, timeAgo } from '@/lib/format';
import { Alert, Badge, Button, ConfirmDialog, Spinner } from '@/components/ui';
import { DocumentStatus, VersionStatusBadge } from './status';
import { ACCEPT, hasSupportedExtension } from './upload-zone';

export function DocumentCard({ doc, onChanged }: { doc: DocumentSummary; onChanged: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const versionInput = useRef<HTMLInputElement>(null);

  // Load details when opened, and again whenever the document changes (a version finished).
  const stamp = `${doc.updatedAt}|${doc.latestVersion.status}|${doc.currentVersion?.id}`;
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api
      .get<{ document: DocumentDetail }>(`/documents/${doc.id}`)
      .then((r) => !cancelled && (setDetail(r.document), setDetailError(null)))
      .catch((err) => !cancelled && setDetailError((err as Error).message));
    return () => {
      cancelled = true;
    };
  }, [open, doc.id, stamp]);

  async function uploadVersion(file: File) {
    setActionError(null);
    if (!hasSupportedExtension(file.name)) {
      setActionError('Unsupported file type. Use PDF, DOCX, TXT or MD.');
      return;
    }
    setUploading(true);
    try {
      await api.upload(`/documents/${doc.id}/versions`, file);
      onChanged();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function remove() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.delete(`/documents/${doc.id}`);
      setConfirmDelete(false);
      onChanged();
    } catch (err) {
      setDeleteError((err as Error).message);
      setDeleting(false);
    }
  }

  /** Starts a chat limited to this document and asks the question there. */
  async function ask(question: string) {
    setAsking(question);
    setActionError(null);
    try {
      const { conversation } = await api.post<{ conversation: ConversationSummary }>(
        '/conversations',
        { documentIds: [doc.id] },
      );
      // Cache Components keeps this page mounted (hidden) after navigating away, so
      // clear the spinner in the same transition: it stops as the chat page appears.
      startTransition(() => {
        router.push(`/chat/${conversation.id}?ask=${encodeURIComponent(question)}`);
        setAsking(null);
      });
    } catch (err) {
      setActionError((err as Error).message);
      setAsking(null);
    }
  }

  const current = doc.currentVersion;
  const latest = doc.latestVersion;
  const meta = [
    latest.format.toUpperCase(),
    formatBytes(latest.sizeBytes),
    latest.pageCount ? `${latest.pageCount} page${latest.pageCount === 1 ? '' : 's'}` : null,
    `v${latest.versionNo}`,
    `updated ${timeAgo(doc.updatedAt)}`,
  ].filter(Boolean);

  return (
    <li className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-center gap-2">
            <Chevron open={open} />
            <h3 className="truncate font-medium" title={doc.title}>
              {doc.title}
            </h3>
          </div>
          <p className="mt-1 pl-6 text-xs text-zinc-500">{meta.join(' · ')}</p>
          <div className="mt-2 pl-6">
            <DocumentStatus doc={doc} />
          </div>
          {latest.status === 'failed' && latest.error && (
            <p className="mt-2 pl-6 text-sm text-red-700 dark:text-red-300">{latest.error}</p>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            busy={uploading}
            onClick={() => versionInput.current?.click()}
            title="Replace with a newer file. The current version keeps answering until the new one is ready."
          >
            New version
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>
            Delete
          </Button>
          <input
            ref={versionInput}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void uploadVersion(f);
            }}
          />
        </div>
      </div>

      {actionError && (
        <div className="px-4 pb-3">
          <Alert>{actionError}</Alert>
        </div>
      )}

      {open && (
        <div className="space-y-5 border-t border-zinc-200 p-4 pl-10 dark:border-zinc-800">
          {detailError && <Alert>{detailError}</Alert>}
          {!detail && !detailError && <Spinner className="size-4 text-zinc-400" />}
          {detail && (
            <>
              {current ? (
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
                    What&apos;s in it
                  </h4>
                  <p className="text-sm text-zinc-700 dark:text-zinc-300">
                    {detail.summary ?? 'No summary is available for this document.'}
                  </p>
                  {detail.suggestedQuestions.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {detail.suggestedQuestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          disabled={asking !== null}
                          onClick={() => void ask(q)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-300 px-3 py-1 text-left text-xs text-zinc-700 hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-indigo-500 dark:hover:text-indigo-300"
                        >
                          {asking === q && <Spinner className="size-3" />}
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              ) : (
                <p className="text-sm text-zinc-500">
                  The summary appears once the first version is ready.
                </p>
              )}

              <section className="space-y-2">
                <h4 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
                  Versions
                </h4>
                <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
                  {detail.versions.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                      <span className="w-8 font-medium">v{v.versionNo}</span>
                      <span className="min-w-0 flex-1 truncate" title={v.filename}>
                        {v.filename}
                      </span>
                      <span className="text-xs text-zinc-500">{formatDate(v.createdAt)}</span>
                      {v.isCurrent ? (
                        <Badge tone="green">Answers from this version</Badge>
                      ) : v.status === 'ready' ? (
                        <Badge>Older version · not searched</Badge>
                      ) : (
                        <VersionStatusBadge version={v} />
                      )}
                      <a
                        href={fileUrl(v.id)}
                        target="_blank"
                        rel="noopener"
                        className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Open file
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete “${doc.title}”?`}
        confirmLabel="Delete permanently"
        busy={deleting}
        error={deleteError}
        onConfirm={() => void remove()}
        onClose={() => {
          if (!deleting) setConfirmDelete(false);
        }}
      >
        <p>
          This permanently deletes{' '}
          {doc.versionCount > 1 ? `all ${doc.versionCount} versions` : 'the file'}, everything
          extracted from it, and any past chat answers based on it. This can&apos;t be undone.
        </p>
      </ConfirmDialog>
    </li>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={`size-4 shrink-0 text-zinc-400 transition-transform ${open ? 'rotate-90' : ''}`}
    >
      <path
        fillRule="evenodd"
        d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
        clipRule="evenodd"
      />
    </svg>
  );
}
