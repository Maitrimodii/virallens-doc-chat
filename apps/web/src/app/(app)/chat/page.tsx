import type { Metadata } from 'next';
import { NewChat } from '@/components/chat/new-chat';

export const metadata: Metadata = { title: 'Chat · Doc Chat' };

export default function Page() {
  return <NewChat />;
}
