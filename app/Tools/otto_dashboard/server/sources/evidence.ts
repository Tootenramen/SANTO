import { existsSync, readFileSync, promises as fsp, watch, type FSWatcher } from 'node:fs';
import { join, basename, extname, relative } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import { sha256File, stableId } from '../core/hash.ts';
import { imageSize, suspectStill } from '../core/images.ts';
import { indexSearch, addLink } from '../core/events.ts';
import { parseNightlyResults, parseMorningReport, parseHarnessResult, askFirstTags, stampToDate } from '../parsers/reports.ts';
import { nowIso, j } from '../db/db.ts';
import { bus } from '../core/bus.ts';
import { log } from '../core/log.ts';
import { isInside } from '../core/paths.ts';

// <EVIDENCE_DIR> - nightly reports, harness results, task evidence folders, stills, backups.
// Read-only. When Z: is unmounted the indexed history stays and the source says "unmounted".

// <kind>/<stamp>/RESULT.md is a harness run of any kind (soak, verify, e2e, ...); 'nightly' has its own RESULTS.md format.
const HARNESS_RESULT = /^(?!nightly\/)([a-z][a-z0-9_-]*)\/([^/]+)\/RESULT\.md$/;
const IMG = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const VID = new Set(['.mp4', '.webm', '.mkv', '.mov', '.avi']);

export class EvidenceSource implements Adapter {
  id = 'evidence';
  private root: string;
  private timer: NodeJS.Timeout | null = null;
  private watcher: FSWatcher | null = null;
  private hashQueue: string[] = [];
  private hashing = false;
  private scanning = false;
  lastScan: { at: string; files: number; ms: number } | null = null;

  private ctx: AppContext;
  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.root = ctx.config.evidence.root;
    ctx.sources.register('evidence', 'evidence', 'Evidence & backups (Z:)',
      'Read-only index of nightly RESULTS.md/REPORT.md, harness RESULT.md, task folders, stills, logs and backup zips. sha256 is computed in the background for files up to the configured limit; larger zips record size only. Frozen archives on Z: are never read. Unmounted Z: keeps the indexed history.');
  }

  mounted(): { ok: boolean; state: 'connected' | 'unmounted' | 'disconnected'; detail: string } {
    if (this.ctx.config.evidence.simulateUnmounted) return { ok: false, state: 'unmounted', detail: 'Z: reported as unmounted (simulated by config evidence.simulateUnmounted)' };
    const drive = this.root.slice(0, 3);
    if (!existsSync(drive)) return { ok: false, state: 'unmounted', detail: `${drive} is not mounted` };
    if (!existsSync(this.root)) return { ok: false, state: 'disconnected', detail: `${this.root} not found on a mounted drive` };
    return { ok: true, state: 'connected', detail: '' };
  }

  async start(): Promise<void> {
    await this.scan(true);
    this.timer = setInterval(() => void this.scan(false), 5 * 60_000);
    this.attachWatch();
  }
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.watcher?.close();
    this.hashQueue.length = 0;
    await this.hashJob;
  }
  private hashJob: Promise<void> = Promise.resolve();

  private attachWatch(): void {
    if (!this.mounted().ok || this.watcher) return;
    try {
      let t: NodeJS.Timeout | null = null;
      this.watcher = watch(this.root, { recursive: true }, () => { if (t) clearTimeout(t); t = setTimeout(() => void this.scan(false), 3000); });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; });
    } catch { /* poll covers it */ }
  }

  async scan(initial: boolean): Promise<void> {
    const m = this.mounted();
    if (!m.ok) {
      const n = this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM artifacts WHERE root = 'evidence'")!.n;
      this.ctx.sources.set('evidence', m.state, `${m.detail}. History intact: ${n} artifacts indexed earlier (last scan ${this.lastScan?.at ?? 'from a previous run'}).`);
      this.watcher?.close(); this.watcher = null;
      return;
    }
    if (this.scanning) return;
    this.scanning = true;
    const t0 = Date.now();
    try {
      const files: string[] = [];
      const walk = async (dir: string, depth: number) => {
        if (depth > 5) return;
        if (this.ctx.config.project.frozenArchives.some((a) => isInside(dir, a))) return;
        let ents;
        try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
          const p = join(dir, e.name);
          if (e.isSymbolicLink()) continue;
          if (e.isDirectory()) await walk(p, depth + 1); else if (e.isFile()) files.push(p);
        }
      };
      await walk(this.root, 0);
      const present = new Set<string>();
      const folderImages = new Map<string, Array<{ id: string; w: number; h: number }>>();
      for (const f of files) {
        const id = stableId('artifact', f.toLowerCase());
        present.add(id);
        let st;
        try { st = await fsp.stat(f); } catch { continue; }
        const rel = relative(this.root, f).replace(/\\/g, '/');
        const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        const ext = extname(f).toLowerCase();
        const prev = this.ctx.db.get<{ size: number; mtime_ms: number; sha256: string | null; width: number | null; height: number | null }>('SELECT size, mtime_ms, sha256, width, height FROM artifacts WHERE id = ?', id);
        const changed = !prev || prev.size !== st.size || prev.mtime_ms !== st.mtimeMs;
        let w = prev?.width ?? null;
        let h = prev?.height ?? null;
        if (IMG.has(ext) && (changed || w === null)) { const d = imageSize(f); w = d?.width ?? null; h = d?.height ?? null; }
        if (changed) {
          const kind = artifactKind(rel, ext);
          const task = rel.split('/')[0];
          this.ctx.db.run(`INSERT INTO artifacts (id, path, root, folder, kind, ext, size, mtime_ms, sha256, hash_note, width, height, captured_at, task, present, first_seen)
            VALUES (?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,1,?)
            ON CONFLICT(id) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, sha256 = NULL, hash_note = excluded.hash_note, width = excluded.width, height = excluded.height, present = 1, kind = excluded.kind`,
            id, f, 'evidence', folder, kind, ext, st.size, st.mtimeMs, st.size > this.ctx.config.evidence.hashMaxBytes ? `not hashed: ${Math.round(st.size / 1048576)} MB exceeds the ${Math.round(this.ctx.config.evidence.hashMaxBytes / 1048576)} MB limit` : 'pending',
            w, h, new Date(st.mtimeMs).toISOString(), task, nowIso());
          indexSearch(this.ctx.db, 'artifact', id, rel, `${kind} ${task} ${basename(f)}`, new Date(st.mtimeMs).toISOString());
          if (st.size <= this.ctx.config.evidence.hashMaxBytes) this.hashQueue.push(id);
        } else if (!prev?.sha256 && st.size <= this.ctx.config.evidence.hashMaxBytes) this.hashQueue.push(id);
        if (w && h && IMG.has(ext)) { const a = folderImages.get(folder) ?? []; a.push({ id, w, h }); folderImages.set(folder, a); }
      }
      // suspect stills, judged against their siblings
      for (const imgs of folderImages.values()) {
        const sib = imgs.map((i) => ({ width: i.w, height: i.h }));
        for (const i of imgs) {
          const reason = suspectStill(i.w, i.h, sib);
          this.ctx.db.run('UPDATE artifacts SET suspect = ?, suspect_reason = ? WHERE id = ?', reason ? 1 : 0, reason, i.id);
        }
      }
      this.ctx.db.run(`UPDATE artifacts SET present = 0 WHERE root = 'evidence' AND id NOT IN (SELECT value FROM json_each(?))`, j([...present]));
      await this.ingestReports(files, initial);
      this.lastScan = { at: nowIso(), files: files.length, ms: Date.now() - t0 };
      const runs = this.ctx.db.get<{ n: number; first: string; last: string }>("SELECT COUNT(*) AS n, MIN(occurred_at) AS first, MAX(occurred_at) AS last FROM harness_runs WHERE kind = 'nightly'")!;
      this.ctx.sources.success('evidence', `${files.length} files · ${runs.n} nightlies (${runs.first?.slice(0, 10) ?? '-'} → ${runs.last?.slice(0, 10) ?? '-'}) · scan ${this.lastScan.ms} ms`, files.length, { from: runs.first, to: runs.last, complete: true });
      this.attachWatch();
      this.hashJob = this.drainHashes();
      bus.publish('ingest', { evidence: this.lastScan });
    } catch (e) {
      this.ctx.sources.set('evidence', 'error', null, (e as Error).message);
      log.error(`evidence scan: ${(e as Error).stack}`);
    } finally { this.scanning = false; }
  }

  private async ingestReports(files: string[], initial: boolean): Promise<void> {
    const norm = (p: string) => relative(this.root, p).replace(/\\/g, '/');
    const reportsByStamp = new Map<string, string>();
    for (const f of files) {
      const rel = norm(f);
      let m = /^nightly\/([^/]+)\/RESULTS\.md$/.exec(rel);
      if (m) { this.ingestNightly(f, m[1], initial); continue; }
      m = /^nightly\/([^/]+)\/REPORT\.md$/.exec(rel);
      if (m) { reportsByStamp.set(m[1], f); continue; }
      m = HARNESS_RESULT.exec(rel);
      if (m) { this.ingestHarness(f, m[1], m[2], initial); continue; }
    }
    const latest = [...reportsByStamp.keys()].sort().pop();
    for (const [stamp, f] of reportsByStamp) this.ingestReport(f, stamp, stamp === latest, initial);
    this.ingestFolders(files, initial);
  }

  private fileTime(path: string): { iso: string } {
    try { const s = require_stat(path); return { iso: new Date(s.mtimeMs).toISOString() }; } catch { return { iso: nowIso() }; }
  }

  private ingestNightly(path: string, stamp: string, initial: boolean): void {
    const text = readFileSync(path, 'utf8');
    const r = parseNightlyResults(text);
    const id = `nightly:${stamp}`;
    const at = this.fileTime(path).iso;
    const exists = this.ctx.db.get<{ id: string; verdict: string | null }>('SELECT id, verdict FROM harness_runs WHERE id = ?', id);
    this.ctx.db.run(`INSERT OR REPLACE INTO harness_runs (id, kind, folder, stamp, occurred_at, verdict, passed, failed, checks_json, commit_ref, report_present, title)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, 'nightly', join(this.root, 'nightly', stamp), stamp, at, r.verdict, r.passed, r.failed,
      j({ checks: r.checks, suites: r.suites, treeClean: r.treeClean }), r.commit,
      existsSync(join(this.root, 'nightly', stamp, 'REPORT.md')) ? 1 : 0, `Nightly ${stamp}`);
    for (const s of r.selftests) this.ctx.db.run('INSERT OR REPLACE INTO selftest_counts (run_id, test, checks, verdict, line, occurred_at) VALUES (?,?,?,?,?,?)', id, s.test, s.checks, s.verdict, s.line, at);
    if (exists && exists.verdict === r.verdict) return;
    const red = r.verdict === 'RED';
    const ev = this.ctx.events.emit({
      source: 'evidence', sourceEventId: `${id}:${r.verdict}:${r.passed}:${r.failed}`, type: red ? 'nightly.red' : 'nightly.green', occurredAt: at, actor: 'otto_verify.sh',
      title: `Nightly ${r.verdict ?? 'NO VERDICT'} — ${r.passed ?? '?'} passed, ${r.failed ?? '?'} failed (${stamp})`,
      summary: red ? r.checks.filter((c) => !c.ok).map((c) => c.text).join(' · ') : r.selftests.map((s) => `${s.test} ${s.checks ?? '?'}`).join(' · '),
      severity: red ? 'error' : r.verdict ? 'notice' : 'warning', status: red ? 'failed' : 'completed', provenance: 'OBSERVED', workstream: 'Verification',
      payload: { stamp, verdict: r.verdict, passed: r.passed, failed: r.failed, commit: r.commit, selftests: r.selftests, suites: r.suites, label: 'harness-reported' },
      ref: { file: path, folder: join(this.root, 'nightly', stamp) }, quiet: initial, searchText: text,
    });
    if (r.commit) {
      const c = this.ctx.db.get<{ hash: string }>('SELECT hash FROM commits WHERE hash LIKE ?', `${r.commit}%`);
      addLink(this.ctx.db, { kind: 'nightly', id }, { kind: 'commit', id: c?.hash ?? r.commit }, 'hash_in_report', `RESULTS.md: "working tree ${r.treeClean ? 'clean' : 'state'} at ${r.commit}"`);
    }
    addLink(this.ctx.db, { kind: 'event', id: ev.id }, { kind: 'nightly', id }, 'same_file');
    indexSearch(this.ctx.db, 'nightly', id, `Nightly ${stamp} ${r.verdict}`, text, at);
  }

  private ingestReport(path: string, stamp: string, latest: boolean, initial: boolean): void {
    const text = readFileSync(path, 'utf8');
    const rep = parseMorningReport(text);
    const at = this.fileTime(path).iso;
    this.ctx.events.emit({
      source: 'evidence', sourceEventId: `report:${stamp}:${stableId(text)}`, type: 'nightly.report', occurredAt: at, actor: 'OTTO',
      title: rep.title ?? `Morning report ${stamp}`, summary: `${rep.decisions.length} numbered decision(s) for the DIRECTOR${rep.greenLine ? ' · ' + rep.greenLine : ''}`,
      severity: rep.decisions.length ? 'notice' : 'info', status: 'completed', provenance: 'OBSERVED', workstream: 'Reports',
      payload: { stamp, decisions: rep.decisions.length, sections: rep.sections, latest }, ref: { file: path }, quiet: initial, searchText: text,
    });
    indexSearch(this.ctx.db, 'report', `report:${stamp}`, rep.title ?? `Report ${stamp}`, text, at);
    for (const d of rep.decisions) {
      const id = `report:${stamp}:${d.number}`;
      const existing = this.ctx.db.get<{ status: string }>('SELECT status FROM decisions WHERE id = ?', id);
      const status = existing?.status && existing.status !== 'open' && existing.status !== 'superseded' ? existing.status : latest ? 'open' : 'superseded';
      this.ctx.db.run(`INSERT INTO decisions (id, origin, source_ref_json, raised_at, question, recommendation, options_json, tags_json, context, status, present, first_seen)
        VALUES (?,?,?,?,?,?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET question = excluded.question, recommendation = excluded.recommendation, options_json = excluded.options_json,
        tags_json = excluded.tags_json, context = excluded.context, status = ?, present = 1`,
        id, 'nightly_report', j({ file: path, line: d.line, stamp, number: d.number }), at, d.question, d.recommendation, j(d.options), j(askFirstTags(d.raw)), d.raw, status, nowIso(), status);
      indexSearch(this.ctx.db, 'decision', id, `Decision ${d.number} (${stamp}): ${d.question}`, d.raw, at);
      if (latest && !existing) {
        this.ctx.events.emit({
          source: 'evidence', sourceEventId: `decision:${id}`, type: 'decision.raised', occurredAt: at, actor: 'OTTO', title: `Decision ${d.number} waiting on the DIRECTOR: ${d.question.slice(0, 120)}`,
          summary: d.recommendation ? `Recommendation: ${d.recommendation}` : 'No recommendation stated', severity: 'notice', status: 'active', provenance: 'OBSERVED',
          payload: { decisionId: id, stamp, number: d.number }, ref: { file: path, line: d.line }, quiet: initial, workstream: 'Decisions',
        });
      }
    }
    if (latest) bus.publish('decision', { report: stamp });
  }

  private ingestHarness(path: string, kind: string, stamp: string, initial: boolean): void {
    const text = readFileSync(path, 'utf8');
    const r = parseHarnessResult(text);
    const id = `${kind}:${stamp}`;
    const at = this.fileTime(path).iso;
    const exists = this.ctx.db.get<{ verdict: string | null }>('SELECT verdict FROM harness_runs WHERE id = ?', id);
    this.ctx.db.run(`INSERT OR REPLACE INTO harness_runs (id, kind, folder, stamp, occurred_at, verdict, passed, failed, checks_json, commit_ref, report_present, title) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)`,
      id, kind, join(this.root, kind, stamp), stamp, at, r.verdict, r.passed, r.failed, j({ checks: r.checks }), null, r.title);
    if (exists && exists.verdict === r.verdict) return;
    this.ctx.events.emit({
      source: 'evidence', sourceEventId: `${id}:${r.verdict}`, type: `harness.${kind}`, occurredAt: at, actor: `Tools/otto_${kind}.sh`,
      title: `${r.title ?? kind} — ${r.verdict ?? 'measurements'}${r.passed !== null ? ` ${r.passed}/${(r.passed ?? 0) + (r.failed ?? 0)}` : ''} (${stamp})`,
      summary: r.checks.filter((c) => !c.ok).map((c) => c.text).join(' · ') || null, severity: r.verdict === 'RED' ? 'error' : 'info',
      status: r.verdict === 'RED' ? 'failed' : 'completed', provenance: 'OBSERVED', workstream: 'Verification',
      payload: { kind, stamp, verdict: r.verdict, passed: r.passed, failed: r.failed, label: 'harness-reported' }, ref: { file: path }, quiet: initial, searchText: text,
    });
  }

  /** One event per task evidence folder (e.g. release_checks_2026-09-13) and per backup zip. */
  private ingestFolders(files: string[], initial: boolean): void {
    const groups = new Map<string, string[]>();
    // top-level folders that hold harness runs (<kind>/<stamp>/RESULT.md) are indexed as runs, not as task folders
    const harnessTops = new Set<string>();
    for (const f of files) { const hm0 = HARNESS_RESULT.exec(relative(this.root, f).replace(/\\/g, '/')); if (hm0) harnessTops.add(hm0[1]); }
    for (const f of files) {
      const rel = relative(this.root, f).replace(/\\/g, '/');
      const top = rel.split('/')[0];
      if (!rel.includes('/')) {
        const zm = /(\d{4}-\d{2}-\d{2})_(\d{4})\.zip$/.exec(rel);
        if (zm) {
          const d = stampToDate(`${zm[1]}_${zm[2]}`)!;
          this.ctx.events.emit({ source: 'evidence', sourceEventId: `backup:${rel}`, type: 'backup.zip', occurredAt: d.toISOString(), actor: 'backup', title: `Backup ${rel}`,
            summary: 'Zip backup on Z: (time from its file name, local)', severity: 'info', status: 'completed', provenance: 'INFERRED', confidence: 0.9, payload: { file: rel }, ref: { file: f }, quiet: initial, workstream: 'Backups' });
        }
        const hm = /^(NEXT_SESSION_PROMPT|AUDIT_PROMPT|README_WAKEUP)[\w-]*?(\d{4}-\d{2}-\d{2})?[\w-]*\.md$/.exec(rel);
        if (hm) this.ctx.events.emit({ source: 'evidence', sourceEventId: `handoff:${rel}`, type: 'handoff.prompt', occurredAt: this.fileTime(f).iso, actor: 'OTTO', title: `Handoff prompt: ${rel}`,
          severity: 'info', status: 'completed', provenance: 'OBSERVED', payload: { file: rel }, ref: { file: f }, quiet: initial, workstream: 'Handoffs', searchText: safeRead(f, 200_000) });
        continue;
      }
      if (top === 'nightly' || harnessTops.has(top)) continue;
      const a = groups.get(top) ?? []; a.push(f); groups.set(top, a);
    }
    for (const [folder, fl] of groups) {
      const dm = /(\d{4}-\d{2}-\d{2})/.exec(folder);
      const mds = fl.filter((f) => f.endsWith('.md'));
      const stills = fl.filter((f) => IMG.has(extname(f).toLowerCase()));
      const suspect = this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM artifacts WHERE root = 'evidence' AND folder LIKE ? AND suspect = 1", `${folder}%`)!.n;
      const newest = Math.max(...fl.map((f) => { try { return require_stat(f).mtimeMs; } catch { return 0; } }));
      const sig = `${fl.length}:${newest}`;
      this.ctx.events.emit({
        source: 'evidence', sourceEventId: `folder:${folder}:${sig}`, type: 'evidence.folder', occurredAt: new Date(newest || Date.now()).toISOString(), actor: null,
        title: `Evidence folder ${folder}: ${fl.length} file(s)${stills.length ? `, ${stills.length} still(s)` : ''}${suspect ? `, ${suspect} SUSPECT` : ''}`,
        summary: mds.map((m) => basename(m)).join(', ') || null, severity: suspect ? 'warning' : 'info', status: 'completed', provenance: 'OBSERVED',
        payload: { folder, files: fl.length, stills: stills.length, suspect, docs: mds.map((m) => relative(this.root, m)), dateInName: dm?.[1] ?? null },
        ref: { folder: join(this.root, folder) }, quiet: initial, workstream: this.ctx.workstreamFor(folder) ?? folderWorkstream(folder),
        searchText: mds.slice(0, 5).map((m) => safeRead(m, 60_000)).join('\n'),
      });
    }
  }

  private async drainHashes(): Promise<void> {
    if (this.hashing) return;
    this.hashing = true;
    try {
      while (this.hashQueue.length) {
        const id = this.hashQueue.shift()!;
        const a = this.ctx.db.get<{ path: string; size: number }>('SELECT path, size FROM artifacts WHERE id = ?', id);
        if (!a || !existsSync(a.path)) continue;
        try {
          const h = await sha256File(a.path);
          this.ctx.db.run("UPDATE artifacts SET sha256 = ?, hash_note = NULL WHERE id = ?", h, id);
        } catch (e) { this.ctx.db.run('UPDATE artifacts SET hash_note = ? WHERE id = ?', `hash failed: ${(e as Error).message}`, id); }
        await new Promise((r) => setTimeout(r, 5)); // stay polite to the disk
      }
    } finally { this.hashing = false; }
  }
}

import { statSync } from 'node:fs';
function require_stat(p: string) { return statSync(p); }
function safeRead(p: string, max: number): string { try { return readFileSync(p, 'utf8').slice(0, max); } catch { return ''; } }

export function artifactKind(rel: string, ext: string): string {
  const b = basename(rel).toLowerCase();
  if (IMG.has(ext)) return /sheet|parity|contact|side.?by|_vs_/.test(b) ? 'contact_sheet' : 'still';
  if (VID.has(ext)) return 'video';
  if (ext === '.log') return 'log';
  if (ext === '.zip') return 'backup';
  if (ext === '.md') return /^(results?|report)\.md$/.test(b) ? 'report' : 'doc';
  if (ext === '.txt' || ext === '.json' || ext === '.csv') return 'data';
  return 'other';
}

function folderWorkstream(folder: string): string | null {
  const f = folder.toLowerCase();
  if (f.includes('lookdev')) return 'Lookdev';
  if (f.includes('econom') || f.includes('tiers')) return 'M1';
  if (f.includes('challenge')) return 'M2';
  if (f.includes('suitstats')) return 'M1c';
  if (f.includes('fab_content')) return 'Content';
  if (f.includes('bible') || f.includes('study')) return 'Bible';
  if (f.includes('stills')) return 'Verification';
  return null;
}
