import type { AppContext } from '../core/ctx.ts';
import { nowIso } from '../db/db.ts';

// Demo mode: a SEPARATE database (demo.sqlite) filled with obviously synthetic, labelled records.
// Never mixed with real history; every title starts with [DEMO].

export function seedDemo(ctx: AppContext): void {
  const has = ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE source_id = 'demo'")!.n;
  ctx.sources.register('demo', 'demo', 'DEMO DATA (synthetic)', 'Synthetic records for trying the interface. Not real project history.');
  ctx.sources.success('demo', 'Demo mode: synthetic data only', has);
  if (has) return;
  const now = Date.now();
  const mk = (h: number) => new Date(now - h * 3600_000).toISOString();
  const rows: Array<[string, string, string, 'info' | 'notice' | 'warning' | 'error']> = [
    ['git.commit', '[DEMO] Synthetic commit: sample change', 'Proof: SELFTEST PASS | 3 checks (synthetic)', 'info'],
    ['nightly.green', '[DEMO] Nightly GREEN — 5 passed, 0 failed', 'synthetic', 'notice'],
    ['app.started', '[DEMO] the watched app started (pid 4242)', 'synthetic', 'info'],
    ['lock.taken', '[DEMO] demo-agent took the build lock', 'synthetic', 'notice'],
    ['nightly.red', '[DEMO] Nightly RED — 4 passed, 1 failed', 'synthetic failure', 'error'],
    ['git.tree_dirty', '[DEMO] Working tree dirty: 2 change(s)', 'synthetic', 'warning'],
  ];
  rows.forEach(([type, title, summary, severity], i) => ctx.events.emit({ source: 'demo', sourceEventId: `demo-${i}`, type, occurredAt: mk(i * 3 + 1), title, summary, severity, status: 'completed', provenance: 'MANUAL', payload: { demo: true }, quiet: true }));
  ctx.db.run(`INSERT OR IGNORE INTO journal (id, kind, title, body, author, author_kind, created_at, updated_at, occurred_at, tags_json, rev) VALUES ('demo-j1','progress','[DEMO] Sample journal entry','Synthetic text for trying the journal.','demo','human',?,?,?,'["demo"]',1)`, nowIso(), nowIso(), nowIso());
}

export function resetDemo(ctx: AppContext): void {
  if (!ctx.config.demo) throw new Error('reset is only available in demo mode (separate database)');
  for (const t of ['events', 'journal', 'journal_revisions', 'links', 'card_meta', 'card_history', 'decision_answers', 'search_fts', 'search_refs', 'notifications']) ctx.db.run(`DELETE FROM ${t}`);
  seedDemo(ctx);
}
