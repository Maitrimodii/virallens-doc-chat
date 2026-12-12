import { Suspense } from 'react';
import { Spinner } from '@/components/ui';
import { AppHeader } from '@/components/shell/app-header';
import { ReloadOnRestore } from '@/components/shell/reload-on-restore';
import { SessionGate } from '@/components/shell/session-gate';

/** Everything here is per-user, so navigations wait for the session check on the server. */
export const instant = false;

export default function AppLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <ReloadOnRestore />
      <Suspense fallback={<Loading />}>
        <SessionGate>
          <AppHeader />
          <div className="min-h-0 flex-1">{children}</div>
        </SessionGate>
      </Suspense>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center text-muted">
      <Spinner />
    </div>
  );
}
