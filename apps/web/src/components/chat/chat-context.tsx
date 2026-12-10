'use client';

import type { ConversationSummary, DocumentSummary } from '@virallens/shared';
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
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);

  const reloadConversations = useCallback(
    () =>
      api.get<{ conversations: ConversationSummary[] }>('/conversations').then(
        (r) => {
          setConversations(r.conversations);
          setConversationsError(null);
        },
        (err: Error) => setConversationsError(err.message),
      ),
    [],
  );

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
      documents,
      reloadConversations,
      reloadDocuments,
      upsertConversation,
      removeConversation,
    }),
    [
      conversations,
      conversationsError,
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
