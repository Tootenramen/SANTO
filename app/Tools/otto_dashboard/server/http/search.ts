import type { Db } from '../db/db.ts';

// FTS5 search across everything indexed. User input is tokenised and quoted, so FTS syntax can't be injected.

export function ftsQuery(q: string): string | null {
  const toks = q.normalize('NFKC').split(/[^\p{L}\p{N}_]+/u).filter((t) => t.length >= 2).slice(0, 12);
  if (!toks.length) return null;
  return toks.map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ');
}

export function linkFor(kind: string, ref: string): string {
  const e = encodeURIComponent(ref);
  switch (kind) {
    case 'event': return `#/activity?event=${e}`;
    case 'commit': return `#/git?commit=${e}`;
    case 'backlog': return `#/board?item=${e}`;
    case 'decision': return `#/decisions?id=${e}`;
    case 'journal': return `#/journal?id=${e}`;
    case 'doc': return `#/knowledge?section=${e}`;
    case 'artifact': return `#/artifacts?id=${e}`;
    case 'session': return `#/agents?session=${e}`;
    case 'memory': return `#/agents?memory=${e}`;
    case 'nightly': return `#/verification?nightly=${e}`;
    case 'report': return `#/verification?report=${e}`;
    default: return `#/search?q=${e}`;
  }
}

export function searchAll(db: Db, q: string, opts: { kinds?: string[]; limit?: number; offset?: number } = {}) {
  const fq = ftsQuery(q);
  if (!fq) return { query: q, results: [] as SearchResult[], total: 0 };
  const kinds = opts.kinds?.filter((k) => /^[a-z_]+$/.test(k)) ?? [];
  const kindSql = kinds.length ? `AND kind IN (${kinds.map(() => '?').join(',')})` : '';
  const rows = db.all<{ kind: string; ref: string; title: string; at: string | null; snip: string; rank: number }>(
    `SELECT kind, ref, title, at, snippet(search_fts, 3, '[[', ']]', ' … ', 14) AS snip, bm25(search_fts, 0, 0, 4.0, 1.0) AS rank
     FROM search_fts WHERE search_fts MATCH ? ${kindSql} ORDER BY rank LIMIT ? OFFSET ?`, fq, ...kinds, opts.limit ?? 50, opts.offset ?? 0);
  const counts = db.all<{ kind: string; n: number }>(`SELECT kind, COUNT(*) AS n FROM search_fts WHERE search_fts MATCH ? GROUP BY kind`, fq);
  return {
    query: q,
    results: rows.map((r) => ({ kind: r.kind, ref: r.ref, title: r.title, at: r.at, snippet: r.snip, link: linkFor(r.kind, r.ref), archive: r.title.startsWith('[ARCHIVE]') })),
    total: counts.reduce((a, c) => a + c.n, 0),
    byKind: Object.fromEntries(counts.map((c) => [c.kind, c.n])),
  };
}
export interface SearchResult { kind: string; ref: string; title: string; at: string | null; snippet: string; link: string; archive?: boolean }
