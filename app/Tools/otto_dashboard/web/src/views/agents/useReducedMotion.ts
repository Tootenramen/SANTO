import { useSyncExternalStore } from 'react';

// Reduced motion is the OS setting OR Mission Control's own Settings -> motion "reduce" (data-motion on <html>).
const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const read = () => !!mq?.matches || document.documentElement.dataset.motion === 'reduce';

function subscribe(cb: () => void) {
  mq?.addEventListener('change', cb);
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
  return () => { mq?.removeEventListener('change', cb); mo.disconnect(); };
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

/** Coarse pointers (touch) and low core counts get the lighter scene and no hover physics. */
export function isLowPower(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
}
export const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches;
