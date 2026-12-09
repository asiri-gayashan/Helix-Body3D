import { useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react';

const COARSE = '(pointer: coarse)';
/** Below this width the 3D view is too small for the full pad panel (about 360 px wide). */
export const COMPACT_BELOW_PX = 720;

function subscribeCoarse(callback: () => void): () => void {
  const query = window.matchMedia(COARSE);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

/** True on touch screens, where targets must be 44 px and keys are not available. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    subscribeCoarse,
    () => window.matchMedia(COARSE).matches,
    () => false,
  );
}

/**
 * The compact controls (one row plus a "More" sheet) are used on touch screens and whenever
 * the 3D view itself, not the window, is too narrow for the full panel. `ref` is any element
 * inside the 3D view; its parent is measured.
 */
export function useCompactControls(ref: RefObject<HTMLElement | null>): boolean {
  const coarse = useCoarsePointer();
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const area = ref.current?.parentElement;
    if (!area) return;
    const update = (width: number) => setNarrow(width < COMPACT_BELOW_PX);
    update(area.clientWidth);
    const observer = new ResizeObserver(([entry]) => entry && update(entry.contentRect.width));
    observer.observe(area);
    return () => observer.disconnect();
  }, [ref]);
  return coarse || narrow;
}
