'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useOnVisible } from '@/lib/use-on-visible';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import type { ConversationSummary } from '@virallens/shared';
import { Plus, Trash } from 'lucide-react';
import { Alert, Button, ConfirmDialog, Spinner, cx } from '@/components/ui';
import { useChat } from './chat-context';

function scopeLabel(ids: string[] | null): string {
  if (ids === null) return 'All documents';
  if (ids.length === 0) return 'Documents deleted';
  return `${ids.length} document${ids.length === 1 ? '' : 's'}`;
}

const DAY = 24 * 60 * 60 * 1000;

/** Splits conversations (newest first) into Today / Yesterday / … sections. */
function byAge(list: ConversationSummary[]): { label: string; items: ConversationSummary[] }[] {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const label = (iso: string) => {
    const t = new Date(iso).getTime();
    if (t >= startOfToday) return 'Today';
    if (t >= startOfToday - DAY) return 'Yesterday';
    if (t >= startOfToday - 7 * DAY) return 'Previous 7 days';
    if (t >= startOfToday - 30 * DAY) return 'Previous 30 days';
    return 'Older';
  };
  const groups: { label: string; items: ConversationSummary[] }[] = [];
  for (const c of list) {
    const l = label(c.updatedAt);
    if (groups.at(-1)?.label === l) groups.at(-1)!.items.push(c);
    else groups.push({ label: l, items: [c] });
  }
  return groups;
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
  const more = useOnVisible<HTMLDivElement>(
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
    <aside className="flex h-full w-full flex-col border-r border-line bg-surface">
      <div className="p-3">
        <Link
          href="/chat"
          onClick={onNavigate}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white shadow-xs transition-colors hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
        >
          <Plus className="size-4" aria-hidden="true" />
          New chat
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
          <div className="flex justify-center py-6 text-muted">
            <Spinner className="size-4" />
          </div>
        )}
        {conversations?.length === 0 && (
          <p className="px-3 py-4 text-sm text-muted">Your conversations will appear here.</p>
        )}
        {conversations &&
          byAge(conversations).map((group) => (
            <section key={group.label} className="mt-3 first:mt-0">
              <h3 className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
                {group.label}
              </h3>
              <ul className="space-y-px">
                {group.items.map((c) => {
                  const active = c.id === params.id;
                  return (
                    <li key={c.id} className="group relative">
                      <Link
                        href={`/chat/${c.id}`}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        className={cx(
                          'block rounded-lg py-2 pr-9 pl-3 text-sm transition-colors',
                          active
                            ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-100'
                            : 'text-ink hover:bg-subtle',
                        )}
                      >
                        <span className={cx('block truncate', active && 'font-medium')}>
                          {c.title}
                        </span>
                        <span
                          className={cx(
                            'block truncate text-xs',
                            active ? 'text-indigo-700/70 dark:text-indigo-300/70' : 'text-muted',
                          )}
                        >
                          {scopeLabel(c.documentIds)} · {timeAgo(c.updatedAt)}
                        </span>
                      </Link>
                      <button
                        type="button"
                        aria-label={`Delete conversation “${c.title}”`}
                        title="Delete conversation"
                        onClick={() => setDeleting({ id: c.id, title: c.title })}
                        className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md p-1.5 text-muted opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-600 focus:opacity-100 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                      >
                        <Trash className="size-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        {hasMoreConversations && (
          <div ref={more} className="flex justify-center py-2 text-muted">
            {loadingMoreConversations && <Spinner className="size-4" />}
          </div>
        )}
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
