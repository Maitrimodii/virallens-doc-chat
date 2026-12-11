'use client';

import { Button } from '@/components/ui';

/**
 * Shown when a page can't render on the server, most often because the API is down or
 * restarting (the signed-in layout checks the session with it on every request). Without
 * this, Next.js shows its generic "Application error" page.
 */
export default function Error({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mx-auto max-w-md space-y-3 px-4 py-16 text-center">
      <p className="font-medium">Can&apos;t reach the server right now</p>
      <p className="text-sm text-zinc-500">This is usually brief. Try again in a moment.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </div>
  );
}
