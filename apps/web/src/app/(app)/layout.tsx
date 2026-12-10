import Link from 'next/link';
import { Suspense } from 'react';
import { Spinner } from '@/components/ui';
import { MainNav, UserMenu } from '@/components/shell/app-header';
import { SessionGate } from '@/components/shell/session-gate';

/** Everything here is per-user, so navigations wait for the session check on the server. */
export const instant = false;

export default function AppLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="flex h-dvh flex-col bg-white dark:bg-zinc-950">
      <Suspense fallback={<Loading />}>
        <SessionGate>
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-200 px-4 dark:border-zinc-800">
            <div className="flex items-center gap-6">
              <Link href="/documents" className="font-semibold tracking-tight">
                Doc Chat
              </Link>
              <MainNav />
            </div>
            <UserMenu />
          </header>
          <div className="min-h-0 flex-1">{children}</div>
        </SessionGate>
      </Suspense>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center text-zinc-400">
      <Spinner />
    </div>
  );
}
