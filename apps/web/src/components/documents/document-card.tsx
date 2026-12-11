'use client';

import type { ConversationSummary, DocumentDetail, DocumentSummary } from '@virallens/shared';
import { useRouter } from 'next/navigation';
import { startTransition, useEffect, useRef, useState } from 'react';
import { api, fileUrl } from '@/lib/api';
import { formatBytes, formatDate, timeAgo } from '@/lib/format';
import { ChevronDown, ExternalLink, FileUp, MessageSquare, Sparkles, Trash } from 'lucide-react';
import { Alert, Badge, ConfirmDialog, IconButton, Spinner, cx } from '@/components/ui';
import { FileIcon } from './file-icon';
import { DocumentStatus, VersionStatusBadge } from './status';
import { ACCEPT, hasSupportedExtension } from './upload-zone';

/** Marks "opening a chat" (no question) in `asking`. */
const CHAT = '\u0000chat';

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

  /** Starts a chat limited to this document, and asks `question` there if one is given. */
  async function ask(question: string | null) {
    setAsking(question ?? CHAT);
    setActionError(null);
    try {
      const { conversation } = await api.post<{ conversation: ConversationSummary }>(
        '/conversations',
        { documentIds: [doc.id] },
      );
      // Cache Components keeps this page mounted (hidden) after navigating away, so
      // clear the spinner in the same transition: it stops as the chat page appears.
      startTransition(() => {
        router.push(
          question
            ? `/chat/${conversation.id}?ask=${encodeURIComponent(question)}`
            : `/chat/${conversation.id}`,
        );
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
    formatBytes(latest.sizeBytes),
    latest.pageCount ? `${latest.pageCount} page${latest.pageCount === 1 ? '' : 's'}` : null,
    `v${latest.versionNo}`,
    `updated ${timeAgo(doc.updatedAt)}`,
  ].filter(Boolean);

  return (
    <li>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <FileIcon format={latest.format} />
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
        >
          <h3 className="truncate text-sm font-medium text-ink" title={doc.title}>
            {doc.title}
          </h3>
          <p className="mt-0.5 truncate text-xs text-muted">{meta.join(' · ')}</p>
          <div className="mt-1.5 sm:hidden">
            <DocumentStatus doc={doc} />
          </div>
        </button>
        <div className="hidden shrink-0 sm:block">
          <DocumentStatus doc={doc} />
        </div>
        <div className="flex shrink-0 items-center">
          {current && (
            <IconButton
              label="Chat about this document"
              disabled={asking !== null}
              onClick={() => void ask(null)}
            >
              {asking === CHAT ? (
                <Spinner className="size-4" />
              ) : (
                <MessageSquare className="size-4" aria-hidden="true" />
              )}
            </IconButton>
          )}
          <IconButton
            label="Upload a new version"
            disabled={uploading}
            onClick={() => versionInput.current?.click()}
          >
            {uploading ? (
              <Spinner className="size-4" />
            ) : (
              <FileUp className="size-4" aria-hidden="true" />
            )}
          </IconButton>
          <IconButton label="Delete document" tone="danger" onClick={() => setConfirmDelete(true)}>
            <Trash className="size-4" aria-hidden="true" />
          </IconButton>
          <IconButton
            label={open ? 'Hide details' : 'Show details'}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <ChevronDown
              className={cx('size-4 transition-transform', open && 'rotate-180')}
              aria-hidden="true"
            />
          </IconButton>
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

      {latest.status === 'failed' && latest.error && (
        <div className="px-4 pb-3 sm:pl-17">
          <Alert>{latest.error}</Alert>
        </div>
      )}
      {actionError && (
        <div className="px-4 pb-3 sm:pl-17">
          <Alert>{actionError}</Alert>
        </div>
      )}

      {open && (
        <div className="space-y-5 border-t border-line bg-subtle/50 px-4 py-4 sm:pl-17">
          {detailError && <Alert>{detailError}</Alert>}
          {!detail && !detailError && <Spinner className="size-4 text-muted" />}
          {detail && (
            <>
              {current ? (
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold tracking-wide text-muted uppercase">
                    Summary
                  </h4>
                  <p className="max-w-prose text-sm leading-relaxed text-ink">
                    {detail.summary ?? 'No summary is available for this document.'}
                  </p>
                  {detail.suggestedQuestions.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <h4 className="text-xs font-semibold tracking-wide text-muted uppercase">
                        Try asking
                      </h4>
                      <div className="flex flex-wrap gap-2">
                        {detail.suggestedQuestions.map((q) => (
                          <button
                            key={q}
                            type="button"
                            disabled={asking !== null}
                            onClick={() => void ask(q)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-surface px-3 py-1.5 text-left text-xs font-medium text-indigo-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-60 dark:border-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-950/60"
                          >
                            {asking === q ? (
                              <Spinner className="size-3" />
                            ) : (
                              <Sparkles className="size-3" aria-hidden="true" />
                            )}
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              ) : (
                <p className="text-sm text-muted">
                  The summary appears once the first version is ready.
                </p>
              )}

              <section className="space-y-2">
                <h4 className="text-xs font-semibold tracking-wide text-muted uppercase">
                  Versions
                </h4>
                <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface text-sm">
                  {detail.versions.map((v) => (
                    <li
                      key={v.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
                    >
                      <span className="w-7 text-xs font-semibold text-muted">v{v.versionNo}</span>
                      <span className="min-w-0 flex-1 truncate" title={v.filename}>
                        {v.filename}
                      </span>
                      <span className="text-xs text-muted">{formatDate(v.createdAt)}</span>
                      {v.isCurrent ? (
                        <Badge tone="green" dot>
                          In use
                        </Badge>
                      ) : v.status === 'ready' ? (
                        <Badge>Older · not searched</Badge>
                      ) : (
                        <VersionStatusBadge version={v} />
                      )}
                      <a
                        href={fileUrl(v.id)}
                        target="_blank"
                        rel="noopener"
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
                      >
                        Open
                        <ExternalLink className="size-3" aria-hidden="true" />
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
