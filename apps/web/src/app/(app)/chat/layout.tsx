import { ChatProvider } from '@/components/chat/chat-context';
import { MobileChats } from '@/components/chat/mobile-chats';
import { ChatSidebar } from '@/components/chat/sidebar';

export default function ChatLayout({ children }: LayoutProps<'/chat'>) {
  return (
    <ChatProvider>
      <div className="flex h-full flex-col md:flex-row">
        <MobileChats />
        <div className="hidden w-72 shrink-0 md:block">
          <ChatSidebar />
        </div>
        <div className="min-h-0 min-w-0 flex-1">{children}</div>
      </div>
    </ChatProvider>
  );
}
