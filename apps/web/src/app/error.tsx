'use client';

import { CloudOff } from 'lucide-react';
import { Button } from '@/components/ui';

/**
 * Shown when a page can't render on the server, most often because the API is down or
 * restarting (the signed-in layout checks the session with it on every request). Without
 * this, Next.js shows its generic "Application error" page.
 */
export default function Error({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-20 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-subtle text-muted">
        <CloudOff className="size-5" aria-hidden="true" />
      </span>
      <p className="font-medium">Can&apos;t reach the server right now</p>
      <p className="text-sm text-muted">This is usually brief. Try again in a moment.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </div>
  );
}
