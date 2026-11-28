import type { Config } from '../config.ts';
import type { Db } from '../db/db.ts';
import type { EventStore } from './events.ts';
import type { SourceRegistry } from './sources.ts';

export interface AppContext {
  config: Config;
  db: Db;
  events: EventStore;
  sources: SourceRegistry;
  dataDir: string;
  startedAt: string;
  /** Resolve the workstream for a project-relative path from config rules. */
  workstreamFor(relPath: string): string | null;
}

export interface Adapter {
  id: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function makeWorkstreamFor(config: Config) {
  return (rel: string): string | null => {
    const p = rel.replace(/\\/g, '/');
    for (const r of config.project.workstreams) if (p.toLowerCase().startsWith(r.match.toLowerCase())) return r.workstream;
    if (/^(src|lib|app|packages)\//.test(p)) return 'Source';
    if (/^(tests?|spec)\//.test(p)) return 'Tests';
    if (p.startsWith('docs/')) return 'Docs';
    if (p.startsWith('Tools/')) return 'Tooling';
    if (/^(config|\.github)\//i.test(p)) return 'Config';
    return null;
  };
}

/** Debounce keyed calls (per path). */
export function keyedDebounce<K>(ms: number, fn: (key: K) => void) {
  const timers = new Map<K, NodeJS.Timeout>();
  return (key: K) => {
    const t = timers.get(key);
    if (t) clearTimeout(t);
    timers.set(key, setTimeout(() => { timers.delete(key); fn(key); }, ms));
  };
}
