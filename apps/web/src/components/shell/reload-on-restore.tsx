'use client';

import { useEffect } from 'react';

/**
 * Reloads a page the browser restores from its back/forward cache. A restored page is a
 * frozen snapshot: the sign-in form still mid-submit (spinner forever), or a signed-out
 * user's documents. A reload asks the server again, which redirects to wherever the
 * current session belongs.
 */
export function ReloadOnRestore() {
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);
  return null;
}
