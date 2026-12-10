'use client';

import { useState } from 'react';
import { ChatSidebar } from './sidebar';

/** On narrow screens the conversation list lives in a drawer behind this button. */
export function MobileChats() {
  const [open, setOpen] = useState(false);
  return (
    <div className="md:hidden">
      <div className="border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className="rounded-md px-2 py-1 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          ☰ Conversations
        </button>
      </div>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close conversations"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-30 bg-black/30"
          />
          <div className="fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] shadow-xl">
            <ChatSidebar onNavigate={() => setOpen(false)} />
          </div>
        </>
      )}
    </div>
  );
}
