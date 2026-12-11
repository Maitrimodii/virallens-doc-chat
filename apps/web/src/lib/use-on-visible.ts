'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Calls `onVisible` when the returned ref's element scrolls into view (within 200px), for
 * loading the next page of a list. Watching restarts whenever `enabled` turns on, so after
 * a page loads, a sentinel that's still in view triggers the next one.
 */
export function useOnVisible<T extends Element>(
  onVisible: () => void,
  enabled: boolean,
  root?: RefObject<Element | null>,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const callback = useRef(onVisible);
  useEffect(() => {
    callback.current = onVisible;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) callback.current();
      },
      { root: root?.current ?? null, rootMargin: '200px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, root]);
  return ref;
}
