'use client';

import type {
  ChatMessage,
  CitationInfo,
  ConversationDetail,
  ConversationSummary,
  MessagePage,
  SendMessageResponse,
} from '@virallens/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useOnVisible } from '@/lib/use-on-visible';
import { Alert, Spinner } from '@/components/ui';
import { useChat } from './chat-context';
import { CitationPanel } from './citation-panel';
import { Composer } from './composer';
import { AssistantMessage, PendingAnswer, UserBubble } from './message';
import { ScopePicker } from './scope-picker';

export function ChatView({ id }: { id: string }) {
  const router = useRouter();
  const ask = useSearchParams().get('ask');
  const { upsertConversation } = useChat();

  const [conversation, setConversation] = useState<ConversationSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  // `passage`: shown with a failed answer, so it backs no claim.
  const [active, setActive] = useState<{
    messageId: string;
    citation: CitationInfo;
    passage: boolean;
  } | null>(null);
  const [scopeError, setScopeError] = useState<string | null>(null);
  const asked = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  /** Older messages exist before the first one shown; pass this to load them. */
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  /** Set while prepending, so the view stays on the message the reader was looking at. */
  const keepPlace = useRef<{ height: number; top: number } | null>(null);
  const shownEnd = useRef<{ lastId: string | undefined; pending: string | null }>({
    lastId: undefined,
    pending: null,
  });

  useEffect(() => {
    // The page remounts this view per conversation (key={id}), so there's no state to reset.
    let cancelled = false;
    api
      .get<{ conversation: ConversationDetail }>(`/conversations/${id}`)
      .then(({ conversation: { messages: msgs, olderCursor: older, ...summary } }) => {
        if (cancelled) return;
        // Cache Components re-runs this when the page is shown again: a load that failed
        // earlier (the API was restarting) must not keep showing its error once this succeeds.
        setLoadError(null);
        setConversation(summary);
        setMessages(msgs);
        setOlderCursor(older);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError({
          status: err instanceof ApiError ? err.status : 0,
          message: (err as Error).message,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const send = useCallback(
    async (question: string) => {
      setPending(question);
      setSendError(null);
      setDraft('');
      try {
        const r = await api.post<SendMessageResponse>(`/conversations/${id}/messages`, {
          content: question,
        });
        setMessages((m) => [...m, r.userMessage, r.assistantMessage]);
        setConversation(r.conversation);
        upsertConversation(r.conversation);
      } catch (err) {
        // Nothing was stored: give the question back so it isn't lost.
        setDraft((d) => d || question);
        setSendError((err as Error).message);
      } finally {
        setPending(null);
      }
    },
    [id, upsertConversation],
  );

  // A question handed over from elsewhere (e.g. a suggested question): ask it once.
  useEffect(() => {
    if (!ask || !conversation || asked.current) return;
    asked.current = true;
    router.replace(`/chat/${id}`);
    void send(ask);
  }, [ask, conversation, id, router, send]);

  const loadOlder = useCallback(async () => {
    const el = scroller.current;
    if (!olderCursor || !el) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await api.get<MessagePage>(
        `/conversations/${id}/messages?before=${encodeURIComponent(olderCursor)}`,
      );
      keepPlace.current = { height: el.scrollHeight, top: el.scrollTop };
      setMessages((m) => {
        const seen = new Set(m.map((x) => x.id));
        return [...page.messages.filter((x) => !seen.has(x.id)), ...m];
      });
      setOlderCursor(page.olderCursor);
    } catch (err) {
      setOlderError((err as Error).message);
    } finally {
      setLoadingOlder(false);
    }
  }, [id, olderCursor]);

  const top = useOnVisible<HTMLDivElement>(
    () => void loadOlder(),
    olderCursor !== null && !loadingOlder && !olderError,
    scroller,
  );

  // Before paint: after older messages are prepended, keep the reader where they were; when a
  // message is added at the end (or the pending answer appears), follow it to the bottom.
  const lastId = messages.at(-1)?.id;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (keepPlace.current) {
      el.scrollTop = el.scrollHeight - keepPlace.current.height + keepPlace.current.top;
      keepPlace.current = null;
    } else if (lastId !== shownEnd.current.lastId || pending !== shownEnd.current.pending) {
      el.scrollTop = el.scrollHeight;
    }
    shownEnd.current = { lastId, pending };
  }, [messages, lastId, pending]);

  async function changeScope(documentIds: string[] | null) {
    setScopeError(null);
    try {
      const r = await api.patch<{ conversation: ConversationSummary }>(`/conversations/${id}`, {
        documentIds,
      });
      setConversation(r.conversation);
      upsertConversation(r.conversation);
    } catch (err) {
      setScopeError((err as Error).message);
    }
  }

  const closePanel = useCallback(() => setActive(null), []);

  if (loadError) {
    return (
      <div className="mx-auto max-w-md space-y-3 px-4 py-16 text-center">
        <p className="font-medium">
          {loadError.status === 404 ? 'Conversation not found' : "Couldn't load this conversation"}
        </p>
        <p className="text-sm text-muted">
          {loadError.status === 404 ? 'It may have been deleted.' : loadError.message}
        </p>
        <Link
          href="/chat"
          className="text-sm font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
        >
          Start a new chat
        </Link>
      </div>
    );
  }

  if (!conversation) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <Spinner />
      </div>
    );
  }

  /** The question a failed reply belongs to: the user message just before it. */
  const questionBefore = (index: number) => {
    for (let i = index - 1; i >= 0; i--)
      if (messages[i]!.role === 'user') return messages[i]!.content;
    return null;
  };

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
            {olderCursor !== null && (
              <div ref={top} className="flex justify-center text-sm text-muted">
                {olderError ? (
                  <button
                    type="button"
                    onClick={() => void loadOlder()}
                    className="text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    Couldn&apos;t load earlier messages. Try again
                  </button>
                ) : (
                  <Spinner className="size-4" />
                )}
              </div>
            )}
            {messages.length === 0 && !pending && (
              <p className="py-10 text-center text-sm text-muted">
                Ask anything about your documents. Every answer cites the passages it came from.
              </p>
            )}
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <UserBubble key={m.id} content={m.content} />
              ) : (
                <AssistantMessage
                  key={m.id}
                  message={m}
                  activeCitation={active && { messageId: active.messageId, n: active.citation.n }}
                  onCite={(c) =>
                    setActive({ messageId: m.id, citation: c, passage: m.outcome === 'failed' })
                  }
                  retrying={pending !== null}
                  onRetry={
                    i === messages.length - 1 && questionBefore(i)
                      ? () => void send(questionBefore(i)!)
                      : undefined
                  }
                />
              ),
            )}
            {pending && (
              <>
                <UserBubble content={pending} />
                <PendingAnswer />
              </>
            )}
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl space-y-2 px-4 pb-4">
          {sendError && <Alert>{sendError}</Alert>}
          {scopeError && <Alert>{scopeError}</Alert>}
          <Composer
            value={draft}
            onChange={setDraft}
            onSubmit={(q) => void send(q)}
            busy={pending !== null}
            autoFocus
            footer={
              <ScopePicker
                value={conversation.documentIds}
                onChange={(ids) => void changeScope(ids)}
                disabled={pending !== null}
              />
            }
          />
        </div>
      </div>

      {active && (
        <>
          <button
            type="button"
            aria-label="Close source"
            onClick={closePanel}
            className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          />
          <div className="fixed inset-y-0 right-0 z-40 w-full max-w-md lg:static lg:z-auto lg:w-96 lg:max-w-none lg:shrink-0">
            <CitationPanel
              citation={active.citation}
              passage={active.passage}
              onClose={closePanel}
            />
          </div>
        </>
      )}
    </div>
  );
}
