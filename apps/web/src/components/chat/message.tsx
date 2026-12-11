'use client';

import type { ChatMessage, CitationInfo } from '@virallens/shared';
import { Badge, Button, Spinner } from '@/components/ui';
import { AnswerText } from './answer-text';

export function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-sm whitespace-pre-wrap text-white">
        {content}
      </div>
    </div>
  );
}

export function PendingAnswer() {
  return (
    <div className="flex items-center gap-2 text-sm text-zinc-500" role="status">
      <Spinner className="size-4" />
      Searching your documents and checking citations…
    </div>
  );
}

export function AssistantMessage({
  message,
  activeCitation,
  onCite,
  onRetry,
  retrying,
}: {
  message: ChatMessage;
  activeCitation: { messageId: string; n: number } | null;
  onCite: (c: CitationInfo) => void;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  if (message.reason === 'source_deleted') {
    return (
      <p className="rounded-xl border border-dashed border-zinc-300 px-4 py-3 text-sm text-zinc-500 dark:border-zinc-700">
        {message.content}
      </p>
    );
  }
  if (message.outcome === 'abstained') {
    return (
      <Notice tone="amber" title="Not found in your documents">
        {message.content}
      </Notice>
    );
  }
  if (message.outcome === 'failed') {
    const passages = message.citations;
    return (
      <div className="space-y-3">
        <Notice
          tone="red"
          title={
            message.reason === 'temporary'
              ? 'Temporary problem'
              : passages.length > 0
                ? 'No verified answer'
                : 'No answer'
          }
        >
          <p>{message.content}</p>
          {message.retryable && onRetry && (
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              busy={retrying}
              onClick={onRetry}
            >
              Try again
            </Button>
          )}
        </Notice>
        {passages.length > 0 && (
          <section className="space-y-1.5" aria-label="Most relevant passages">
            <p className="text-xs font-medium text-zinc-500">
              Most relevant passages, as found (not an answer)
            </p>
            <ul className="space-y-1.5">
              {passages.map((p) => (
                <li key={p.n}>
                  <button
                    type="button"
                    onClick={() => onCite(p)}
                    className={`w-full rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      isActiveIn(activeCitation, message.id, p.n)
                        ? 'border-indigo-400 bg-indigo-50 dark:border-indigo-600 dark:bg-indigo-950'
                        : 'border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 font-medium text-zinc-900 dark:text-zinc-100">
                      <span className="truncate">{p.title}</span>
                      {p.page != null && (
                        <span className="shrink-0 text-zinc-500">p. {p.page}</span>
                      )}
                      {p.superseded && <Badge tone="amber">older version</Badge>}
                    </span>
                    {p.snippet && (
                      <span className="mt-1 line-clamp-3 text-zinc-600 dark:text-zinc-400">
                        {p.snippet}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  const byNumber = new Map(message.citations.map((c) => [c.n, c]));
  const isActive = (n: number) => isActiveIn(activeCitation, message.id, n);
  const anyStale = message.citations.some((c) => c.superseded || c.deleted);

  return (
    <div className="space-y-3 text-sm text-zinc-900 dark:text-zinc-100">
      <AnswerText
        text={message.content}
        citationNumbers={new Set(byNumber.keys())}
        onCite={(n) => {
          const c = byNumber.get(n);
          if (c) onCite(c);
        }}
      />
      {message.citations.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-zinc-500">Sources</p>
          <ul className="flex flex-wrap gap-1.5">
            {message.citations.map((c) => (
              <li key={c.n}>
                <button
                  type="button"
                  onClick={() => onCite(c)}
                  className={`flex max-w-72 items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-xs transition-colors ${
                    isActive(c.n)
                      ? 'border-indigo-400 bg-indigo-50 dark:border-indigo-600 dark:bg-indigo-950'
                      : 'border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                  }`}
                >
                  <span
                    className={`inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-[11px] font-semibold ${
                      isActive(c.n)
                        ? 'bg-indigo-600 text-white'
                        : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                    }`}
                  >
                    {c.n}
                  </span>
                  <span className="truncate">{c.title}</span>
                  {c.page != null && <span className="shrink-0 text-zinc-500">p. {c.page}</span>}
                  {c.deleted && <Badge tone="red">deleted</Badge>}
                  {c.superseded && <Badge tone="amber">older version</Badge>}
                </button>
              </li>
            ))}
          </ul>
          {anyStale && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Some sources have changed since this answer was given.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function isActiveIn(
  active: { messageId: string; n: number } | null,
  messageId: string,
  n: number,
): boolean {
  return active?.messageId === messageId && active.n === n;
}

function Notice({
  tone,
  title,
  children,
}: {
  tone: 'amber' | 'red';
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-xl border px-4 py-3 text-sm ${
        tone === 'amber'
          ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100'
          : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100'
      }`}
    >
      <p className="mb-1 font-medium">{title}</p>
      {children}
    </div>
  );
}
