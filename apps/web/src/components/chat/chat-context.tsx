'use client';

import type { ConversationPage, ConversationSummary, DocumentSummary } from '@virallens/shared';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from '@/lib/api';

interface ChatState {
  conversations: ConversationSummary[] | null;
  conversationsError: string | null;
  /** More (older) conversations to load as the list is scrolled. */
  hasMoreConversations: boolean;
  loadingMoreConversations: boolean;
  loadMoreConversations: () => Promise<void>;
  /** The user's documents, for the scope picker and citation titles. */
  documents: DocumentSummary[] | null;
  reloadConversations: () => Promise<void>;
  reloadDocuments: () => Promise<void>;
  /** Insert or update a conversation and keep the list newest-first. */
  upsertConversation: (c: ConversationSummary) => void;
  removeConversation: (id: string) => void;
}

const ChatContext = createContext<ChatState | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);

  /** The first page again: what's most recently active. Pages loaded below it are dropped. */
  const reloadConversations = useCallback(
    () =>
      api.get<ConversationPage>('/conversations').then(
        (r) => {
          setConversations(r.conversations);
          setNextCursor(r.nextCursor);
          setConversationsError(null);
        },
        (err: Error) => setConversationsError(err.message),
      ),
    [],
  );

  const loadMoreConversations = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api.get<ConversationPage>(
        `/conversations?before=${encodeURIComponent(nextCursor)}`,
      );
      // A conversation that moved up since the last page is already listed: skip it.
      setConversations((list) => {
        const seen = new Set((list ?? []).map((c) => c.id));
        return [...(list ?? []), ...r.conversations.filter((c) => !seen.has(c.id))];
      });
      setNextCursor(r.nextCursor);
    } catch (err) {
      setConversationsError((err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore]);

  const reloadDocuments = useCallback(
    () =>
      api.get<{ documents: DocumentSummary[] }>('/documents').then(
        (r) => setDocuments(r.documents),
        () => undefined, // the scope picker just shows no options; chatting still works
      ),
    [],
  );

  useEffect(() => {
    void reloadConversations();
    void reloadDocuments();
  }, [reloadConversations, reloadDocuments]);

  const upsertConversation = useCallback((c: ConversationSummary) => {
    setConversations((list) =>
      [c, ...(list ?? []).filter((x) => x.id !== c.id)].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
    );
  }, []);

  const removeConversation = useCallback((id: string) => {
    setConversations((list) => (list ?? []).filter((x) => x.id !== id));
  }, []);

  const value = useMemo(
    () => ({
      conversations,
      conversationsError,
      hasMoreConversations: nextCursor !== null,
      loadingMoreConversations: loadingMore,
      loadMoreConversations,
      documents,
      reloadConversations,
      reloadDocuments,
      upsertConversation,
      removeConversation,
    }),
    [
      conversations,
      conversationsError,
      nextCursor,
      loadingMore,
      loadMoreConversations,
      documents,
      reloadConversations,
      reloadDocuments,
      upsertConversation,
      removeConversation,
    ],
  );
  return <ChatContext value={value}>{children}</ChatContext>;
}

export function useChat(): ChatState {
  const ctx = use(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside ChatProvider');
  return ctx;
}
