import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The registered lanes, straight from Tools/otto_categories.json. Known the instant the app starts, so the home
// board can show every lane as "queued" before the machine reader has made its first poll.

export interface Lane { id: string; label: string; agent: string | null; focus: string }

export function readLanes(root: string): Lane[] {
  const f = join(root, 'Tools', 'otto_categories.json');
  if (!existsSync(f)) return [];
  try {
    const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) as { categories?: Array<Record<string, unknown>> };
    return (j.categories ?? []).map((c) => ({
      id: String(c.id ?? ''), label: String(c.label ?? c.id ?? ''), agent: c.agent ? String(c.agent) : null, focus: String(c.focus ?? '').slice(0, 240),
    })).filter((c) => c.id);
  } catch { return []; }
}
