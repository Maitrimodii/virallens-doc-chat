'use client';

import { Menu } from 'lucide-react';
import { useState } from 'react';
import { ChatSidebar } from './sidebar';

/** On narrow screens the conversation list lives in a drawer behind this button. */
export function MobileChats() {
  const [open, setOpen] = useState(false);
  return (
    <div className="md:hidden">
      <div className="border-b border-line bg-surface px-3 py-1.5">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-ink hover:bg-subtle"
        >
          <Menu className="size-4 text-muted" aria-hidden="true" />
          Conversations
        </button>
      </div>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close conversations"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[1px]"
          />
          <div className="fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] shadow-xl">
            <ChatSidebar onNavigate={() => setOpen(false)} />
          </div>
        </>
      )}
    </div>
  );
}
