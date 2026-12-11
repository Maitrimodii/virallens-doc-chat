'use client';

import type { ConversationSummary } from '@virallens/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startTransition, useState } from 'react';
import { api } from '@/lib/api';
import { Alert } from '@/components/ui';
import { LogoMark } from '@/components/shell/logo';
import { useChat } from './chat-context';
import { Composer } from './composer';
import { ScopePicker } from './scope-picker';

export function NewChat() {
  const router = useRouter();
  const { documents, upsertConversation } = useChat();
  const [draft, setDraft] = useState('');
  const [scope, setScope] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(question: string) {
    setBusy(true);
    setError(null);
    try {
      const { conversation } = await api.post<{ conversation: ConversationSummary }>(
        '/conversations',
        { documentIds: scope },
      );
      upsertConversation(conversation);
      // Cache Components keeps this page mounted (hidden) after navigating away: reset it in
      // the same transition, so "New chat" comes back empty rather than busy with the old question.
      startTransition(() => {
        router.push(`/chat/${conversation.id}?ask=${encodeURIComponent(question)}`);
        setBusy(false);
        setDraft('');
        setScope(null);
      });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const ready = documents?.filter((d) => d.currentVersion).length ?? null;

  return (
    <div className="flex h-full flex-col items-center justify-center overflow-y-auto px-4 py-8">
      <div className="w-full max-w-2xl space-y-6">
        <div className="flex flex-col items-center text-center">
          <LogoMark className="size-11 rounded-xl" />
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">What do you want to know?</h1>
          <p className="mt-1.5 max-w-md text-sm text-muted">
            Answers come only from your documents, with a citation for every claim. If the answer
            isn&apos;t there, you&apos;ll be told.
          </p>
        </div>
        {ready === 0 && (
          <Alert tone="amber">
            You don&apos;t have any ready documents yet.{' '}
            <Link href="/documents" className="font-medium underline underline-offset-2">
              Upload one
            </Link>{' '}
            first.
          </Alert>
        )}
        {error && <Alert>{error}</Alert>}
        <Composer
          value={draft}
          onChange={setDraft}
          onSubmit={(q) => void start(q)}
          busy={busy}
          autoFocus
          footer={<ScopePicker value={scope} onChange={setScope} disabled={busy} />}
        />
        <p className="text-center text-xs text-muted">
          Press Enter to send, Shift + Enter for a new line.
        </p>
      </div>
    </div>
  );
}
