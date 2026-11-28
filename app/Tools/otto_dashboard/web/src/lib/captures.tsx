import { useMemo } from 'react';
import { useApi } from './hooks';
import type { LuminaSlide } from '@/components/shadcn/lumina-interactive-list';
import type { HeroFrame } from '@/components/hero';

interface Capture { id: string; path: string; folder: string; width: number | null; height: number | null; suspect: number | boolean | null; mtime_ms: number }

/** Real captured stills for the Lumina slider: newest first, suspect frames excluded, at most two per folder. Never stock imagery. */
export function useCaptureSlides(max = 6): LuminaSlide[] {
  const { data } = useApi<{ artifacts: Capture[] }>('/api/artifacts?kind=still,contact_sheet&limit=120');
  return useMemo(() => {
    const ok = (data?.artifacts ?? []).filter((a) => !a.suspect && (a.width ?? 0) >= 800 && (a.height ?? 0) >= 400);
    const picked: Capture[] = [];
    const perFolder = new Map<string, number>();
    for (const a of ok) {
      const n = perFolder.get(a.folder) ?? 0;
      if (n < 2) { picked.push(a); perFolder.set(a.folder, n + 1); }
      if (picked.length >= max) break;
    }
    return picked.map((a) => {
      const name = a.path.split(/[\\/]/).pop()!.replace(/\.\w+$/, '');
      return {
        id: a.id,
        media: `/api/artifacts/${a.id}/file`,
        title: name.replace(/^still_/, '').replace(/^\d{6}_/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40),
        eyebrow: `${a.folder.split('/')[0].replace(/_/g, ' ')} · ${a.width}×${a.height}`,
        description: <>Captured {new Date(a.mtime_ms).toLocaleDateString()} · <a href={`#/artifacts?id=${a.id}`}>open the evidence</a></>,
      };
    });
  }, [data, max]);
}

/**
 * Frames for the cinematic hero. Wider net than the slider: up to `max` stills, newest first, at most
 * three per folder so one busy capture run cannot fill the whole rotation, and only landscape frames,
 * since each one is shown full-bleed behind the copy. Real captures only — never stock imagery.
 */
export function useHeroFrames(max = 12): HeroFrame[] {
  const { data } = useApi<{ artifacts: Capture[] }>('/api/artifacts?kind=still,contact_sheet&limit=200');
  return useMemo(() => {
    const ok = (data?.artifacts ?? []).filter((a) => !a.suspect && (a.width ?? 0) >= 1000 && (a.height ?? 0) >= 500 && (a.width ?? 0) > (a.height ?? 0));
    // Deal one frame per subject at a time (terrain, lobby, …) and go round again until the rotation is
    // full. Grouping by the capture SUBJECT rather than the timestamped run inside it keeps one night of
    // shooting from filling the whole cycle, and the round-robin still fills it when only one subject exists.
    const bySubject = new Map<string, Capture[]>();
    for (const a of ok) {
      const subject = a.folder.split('/')[0];
      const list = bySubject.get(subject);
      if (list) list.push(a); else bySubject.set(subject, [a]);
    }
    const queues = [...bySubject.values()];
    const picked: Capture[] = [];
    for (let round = 0; picked.length < max; round++) {
      let dealt = false;
      for (const q of queues) {
        if (round < q.length) { picked.push(q[round]); dealt = true; }
        if (picked.length >= max) break;
      }
      if (!dealt) break;
    }
    return picked.map((a) => ({
      id: a.id,
      src: `/api/artifacts/${a.id}/file`,
      title: (a.path.split(/[\\/]/).pop() ?? a.path).replace(/\.\w+$/, '').replace(/^still_/, '').replace(/^\d{6}_/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 28),
      folder: a.folder.split('/')[0].replace(/_/g, ' '),
      at: a.mtime_ms,
    }));
  }, [data, max]);
}
