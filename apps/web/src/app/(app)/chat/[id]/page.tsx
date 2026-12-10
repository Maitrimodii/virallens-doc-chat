import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ChatView } from '@/components/chat/chat-view';

export const metadata: Metadata = { title: 'Chat · Doc Chat' };

export default async function Page({ params }: PageProps<'/chat/[id]'>) {
  const { id } = await params;
  // ChatView reads ?ask=, which needs its own Suspense boundary under Cache Components.
  return (
    <Suspense>
      <ChatView key={id} id={id} />
    </Suspense>
  );
}
