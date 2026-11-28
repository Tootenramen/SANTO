import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import type { ProcessMonitor, ProcInfo } from '../core/processes.ts';
import { nowIso } from '../db/db.ts';
import { bus } from '../core/bus.ts';

// The watched application: whatever the project says launches (a dev server, a game, a simulator) and whatever
// builds it. Process-observed only; it knows no engine and starts nothing. Tools/otto_profile.json decides what
// to watch: watch_processes (name globs), watch_build_regex (matched against process names), watch_label.
// With no profile, or an empty watch list, nothing is watched and the source says so.

export interface AppState {
  running: boolean; pids: number[]; since: string | null; memKb: number;
  /** processes matching watch_build_regex: a build is in progress while this is above 0 */
  building: number;
  label: string; watching: string[]; configured: boolean;
}

function globToRe(g: string): RegExp {
  const esc = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + esc + '(?:\\.exe)?$', 'i');
}

export class AppSource implements Adapter {
  id = 'app';
  state: AppState = { running: false, pids: [], since: null, memKb: 0, building: 0, label: 'app', watching: [], configured: false };
  private watch: RegExp[] = [];
  private buildRe: RegExp | null = null;

  private ctx: AppContext;
  private procs: ProcessMonitor;
  constructor(ctx: AppContext, procs: ProcessMonitor) {
    this.ctx = ctx; this.procs = procs;
    ctx.sources.register('app-processes', 'app', 'Watched application',
      'Process-observed via tasklist (no admin). Which processes count as "the app", and which as a build, comes from Tools/otto_profile.json (watch_processes, watch_build_regex). Never starts or stops anything.');
  }

  /** Re-read the profile. Cheap; called at start and whenever the watch list is asked for. */
  loadProfile(): void {
    let prof: Record<string, unknown> = {};
    try {
      const f = join(this.ctx.config.project.root, 'Tools', 'otto_profile.json');
      if (existsSync(f)) prof = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')) as Record<string, unknown>;
    } catch { /* an unreadable profile watches nothing; the guard hook reports it */ }
    const names = Array.isArray(prof.watch_processes) ? (prof.watch_processes as unknown[]).map(String).filter(Boolean) : [];
    this.watch = names.map(globToRe);
    let re: RegExp | null = null;
    if (typeof prof.watch_build_regex === 'string' && prof.watch_build_regex) { try { re = new RegExp(prof.watch_build_regex, 'i'); } catch { re = null; } }
    this.buildRe = re;
    this.state = { ...this.state, watching: names, configured: names.length > 0 || !!re, label: typeof prof.watch_label === 'string' && prof.watch_label ? prof.watch_label : 'app' };
  }

  async start(): Promise<void> {
    this.loadProfile();
    this.procs.onChange((p) => this.onProcesses(p));
    this.onProcesses(this.procs.snapshot);
  }
  async stop(): Promise<void> { /* nothing to release */ }

  private onProcesses(p: ProcInfo[]): void {
    const was = this.state.running;
    const prevPids = this.state.pids;
    const hit = this.watch.length ? p.filter((x) => this.watch.some((re) => re.test(x.name))) : [];
    const pids = hit.map((x) => x.pid);
    const building = this.buildRe ? p.filter((x) => this.buildRe!.test(x.name)).length : 0;
    this.state = {
      ...this.state, running: hit.length > 0, pids, since: hit.length ? (was ? this.state.since : nowIso()) : null,
      memKb: hit.reduce((a, x) => a + x.memKb, 0), building,
    };
    for (const pid of pids) if (!prevPids.includes(pid) && this.procs.snapshot.length) {
      this.ctx.events.emit({ source: 'app-processes', sourceEventId: `app:${pid}:start`, type: 'app.started', occurredAt: nowIso(), title: `${this.state.label} started (pid ${pid})`,
        severity: 'info', status: 'active', provenance: 'OBSERVED', payload: { pid, label: 'process-observed' }, workstream: null });
    }
    for (const pid of prevPids) if (!pids.includes(pid)) {
      this.ctx.events.emit({ source: 'app-processes', sourceEventId: `app:${pid}:exit`, type: 'app.exited', occurredAt: nowIso(), title: `${this.state.label} exited (pid ${pid})`,
        severity: 'info', status: 'completed', provenance: 'OBSERVED', payload: { pid, label: 'process-observed' }, workstream: null });
    }
    if (!this.procs.ok) this.ctx.sources.set('app-processes', 'error', null, this.procs.error);
    else if (!this.state.configured) this.ctx.sources.set('app-processes', 'disconnected', 'Nothing watched: add watch_processes to Tools/otto_profile.json');
    else this.ctx.sources.success('app-processes', this.state.running ? `${this.state.label} running (pid ${pids.join(', ')})` : `${this.state.label} not running${building ? ` · ${building} build process(es) active` : ''}`);
    if (was !== this.state.running || prevPids.join() !== pids.join()) bus.publish('app', this.state);
  }

  status(): AppState { return this.state; }
}
