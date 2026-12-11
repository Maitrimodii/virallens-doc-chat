'use client';

import type { ChatMessage, CitationInfo } from '@virallens/shared';
import { FileX, RefreshCw, SearchX, ShieldQuestion, TriangleExclamationPoint } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge, Button, cx } from '@/components/ui';
import { LogoMark } from '@/components/shell/logo';
import { AnswerText } from './answer-text';

export function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-white shadow-xs">
        {content}
      </div>
    </div>
  );
}

/** The assistant's side of the conversation: its mark, then the reply. */
function AssistantRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <LogoMark className="mt-0.5 size-7 rounded-lg" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function PendingAnswer() {
  return (
    <AssistantRow>
      <div className="flex items-center gap-2.5 pt-1 text-sm text-muted" role="status">
        <span className="flex gap-1" aria-hidden="true">
          <span className="size-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.3s]" />
          <span className="size-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.15s]" />
          <span className="size-1.5 animate-bounce rounded-full bg-indigo-400" />
        </span>
        Searching your documents and checking citations…
      </div>
    </AssistantRow>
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
      <AssistantRow>
        <p className="flex items-center gap-2 rounded-xl border border-dashed border-line-strong px-4 py-3 text-sm text-muted">
          <FileX className="size-4 shrink-0" aria-hidden="true" />
          {message.content}
        </p>
      </AssistantRow>
    );
  }
  if (message.outcome === 'abstained') {
    return (
      <AssistantRow>
        <Notice tone="amber" icon={SearchX} title="Not found in your documents">
          {message.content}
        </Notice>
      </AssistantRow>
    );
  }
  if (message.outcome === 'failed') {
    const passages = message.citations;
    // Couldn't verify = the app being careful (amber); anything else is an actual error (red).
    const careful = message.reason === 'unverifiable';
    return (
      <AssistantRow>
        <div className="space-y-3">
          <Notice
            tone={careful ? 'amber' : 'red'}
            icon={careful ? ShieldQuestion : TriangleExclamationPoint}
            title={
              message.reason === 'temporary'
                ? 'Temporary problem'
                : careful
                  ? 'No verified answer'
                  : 'No answer'
            }
            action={
              message.retryable && onRetry ? (
                <Button size="sm" variant="secondary" busy={retrying} onClick={onRetry}>
                  {!retrying && <RefreshCw className="size-3.5" aria-hidden="true" />}
                  Try again
                </Button>
              ) : null
            }
          >
            {message.content}
          </Notice>
          {passages.length > 0 && (
            <section className="space-y-2" aria-label="Most relevant passages">
              <p className="text-xs font-medium text-muted">
                Most relevant passages, as found (not an answer)
              </p>
              <ul className="space-y-1.5">
                {passages.map((p) => (
                  <li key={p.n}>
                    <button
                      type="button"
                      onClick={() => onCite(p)}
                      className={cx(
                        'w-full rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                        isActiveIn(activeCitation, message.id, p.n)
                          ? 'border-indigo-300 bg-indigo-50 dark:border-indigo-700 dark:bg-indigo-950/60'
                          : 'border-line bg-surface hover:border-line-strong hover:bg-subtle',
                      )}
                    >
                      <span className="flex items-center gap-1.5 font-medium text-ink">
                        <span className="truncate">{p.title}</span>
                        {p.page != null && (
                          <span className="shrink-0 font-normal text-muted">p. {p.page}</span>
                        )}
                        {p.superseded && <Badge tone="amber">older version</Badge>}
                      </span>
                      {p.snippet && (
                        <span className="mt-1 line-clamp-3 text-muted">{p.snippet}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </AssistantRow>
    );
  }

  const byNumber = new Map(message.citations.map((c) => [c.n, c]));
  const isActive = (n: number) => isActiveIn(activeCitation, message.id, n);
  const anyStale = message.citations.some((c) => c.superseded || c.deleted);

  return (
    <AssistantRow>
      <div className="space-y-3 text-sm text-ink">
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
            <p className="text-xs font-medium text-muted">Sources</p>
            <ul className="flex flex-wrap gap-1.5">
              {message.citations.map((c) => (
                <li key={c.n}>
                  <button
                    type="button"
                    onClick={() => onCite(c)}
                    className={cx(
                      'flex max-w-72 items-center gap-1.5 rounded-lg border py-1 pr-2 pl-1 text-left text-xs transition-colors',
                      isActive(c.n)
                        ? 'border-indigo-300 bg-indigo-50 dark:border-indigo-700 dark:bg-indigo-950/60'
                        : 'border-line bg-surface hover:border-line-strong hover:bg-subtle',
                    )}
                  >
                    <span
                      className={cx(
                        'inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-[11px] font-semibold',
                        isActive(c.n)
                          ? 'bg-indigo-600 text-white'
                          : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300',
                      )}
                    >
                      {c.n}
                    </span>
                    <span className="truncate font-medium">{c.title}</span>
                    {c.page != null && <span className="shrink-0 text-muted">p. {c.page}</span>}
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
    </AssistantRow>
  );
}

function isActiveIn(
  active: { messageId: string; n: number } | null,
  messageId: string,
  n: number,
): boolean {
  return active?.messageId === messageId && active.n === n;
}

const NOTICE_TONES = {
  amber: {
    box: 'border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/30',
    icon: 'text-amber-600 dark:text-amber-400',
    title: 'text-amber-900 dark:text-amber-200',
  },
  red: {
    box: 'border-red-200 bg-red-50/70 dark:border-red-900/60 dark:bg-red-950/30',
    icon: 'text-red-600 dark:text-red-400',
    title: 'text-red-900 dark:text-red-200',
  },
};

function Notice({
  tone,
  icon: Icon,
  title,
  action,
  children,
}: {
  tone: 'amber' | 'red';
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const t = NOTICE_TONES[tone];
  return (
    <div className={cx('flex gap-3 rounded-xl border px-4 py-3 text-sm', t.box)}>
      <Icon className={cx('mt-0.5 size-4 shrink-0', t.icon)} aria-hidden={true} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className={cx('font-medium', t.title)}>{title}</p>
        <p className="leading-relaxed text-ink/80">{children}</p>
        {action && <div className="pt-1.5">{action}</div>}
      </div>
    </div>
  );
}
