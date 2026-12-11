'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useOnVisible } from '@/lib/use-on-visible';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { Alert, Button, ConfirmDialog, Spinner, cx } from '@/components/ui';
import { useChat } from './chat-context';

function scopeLabel(ids: string[] | null): string {
  if (ids === null) return 'All documents';
  if (ids.length === 0) return 'Documents deleted';
  return `${ids.length} document${ids.length === 1 ? '' : 's'}`;
}

/** `onNavigate` lets the mobile drawer close itself when a conversation is picked. */
export function ChatSidebar({ onNavigate }: { onNavigate?: () => void } = {}) {
  const {
    conversations,
    conversationsError,
    removeConversation,
    reloadConversations,
    hasMoreConversations,
    loadingMoreConversations,
    loadMoreConversations,
  } = useChat();
  const nav = useRef<HTMLElement>(null);
  const more = useOnVisible<HTMLLIElement>(
    () => void loadMoreConversations(),
    hasMoreConversations && !loadingMoreConversations && !conversationsError,
    nav,
  );
  const params = useParams<{ id?: string }>();
  const router = useRouter();
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/conversations/${deleting.id}`);
      removeConversation(deleting.id);
      if (params.id === deleting.id) router.replace('/chat');
      setDeleting(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="flex h-full w-full flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/40">
      <div className="p-3">
        <Link
          href="/chat"
          onClick={onNavigate}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-500"
        >
          + New chat
        </Link>
      </div>
      <nav
        ref={nav}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
        aria-label="Conversations"
      >
        {conversationsError && (
          <Alert>
            {conversationsError}{' '}
            <Button size="sm" variant="ghost" onClick={() => void reloadConversations()}>
              Retry
            </Button>
          </Alert>
        )}
        {conversations === null && !conversationsError && (
          <div className="flex justify-center py-6 text-zinc-400">
            <Spinner className="size-4" />
          </div>
        )}
        {conversations?.length === 0 && (
          <p className="px-2 py-4 text-sm text-zinc-500">No conversations yet.</p>
        )}
        <ul className="space-y-0.5">
          {conversations?.map((c) => {
            const active = c.id === params.id;
            return (
              <li key={c.id} className="group relative">
                <Link
                  href={`/chat/${c.id}`}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'block rounded-lg py-2 pr-8 pl-3 text-sm',
                    active
                      ? 'bg-white font-medium shadow-xs dark:bg-zinc-800'
                      : 'text-zinc-700 hover:bg-white/70 dark:text-zinc-300 dark:hover:bg-zinc-800/60',
                  )}
                >
                  <span className="block truncate">{c.title}</span>
                  <span className="block text-xs font-normal text-zinc-500">
                    {scopeLabel(c.documentIds)}
                    {' · '}
                    {timeAgo(c.updatedAt)}
                  </span>
                </Link>
                <button
                  type="button"
                  aria-label={`Delete conversation “${c.title}”`}
                  onClick={() => setDeleting({ id: c.id, title: c.title })}
                  className="absolute top-2 right-1.5 rounded p-1 text-zinc-400 opacity-0 group-hover:opacity-100 hover:bg-zinc-200 hover:text-zinc-700 focus:opacity-100 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
                >
                  <svg
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="size-4"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M8.75 1A2.75 2.75 0 0 0 6 3.75v.44c-.8.08-1.58.18-2.36.3a.75.75 0 1 0 .22 1.49l.15-.02.8 10.4A2.75 2.75 0 0 0 7.55 19h4.9a2.75 2.75 0 0 0 2.74-2.54l.8-10.4.15.02a.75.75 0 0 0 .22-1.49c-.78-.12-1.56-.22-2.36-.3v-.44A2.75 2.75 0 0 0 11.25 1h-2.5ZM10 4c.84 0 1.67.03 2.5.08v-.33c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.33C8.33 4.03 9.16 4 10 4Z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>
              </li>
            );
          })}
          {hasMoreConversations && (
            <li ref={more} className="flex justify-center py-2 text-zinc-400">
              {loadingMoreConversations && <Spinner className="size-4" />}
            </li>
          )}
        </ul>
      </nav>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this conversation?"
        confirmLabel="Delete"
        busy={busy}
        error={error}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!busy) setDeleting(null);
        }}
      >
        “{deleting?.title}” and all its messages will be permanently deleted. Your documents are not
        affected.
      </ConfirmDialog>
    </aside>
  );
}
