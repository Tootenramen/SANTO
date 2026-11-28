import { statfsSync, existsSync } from 'node:fs';
import type { Adapter, AppContext } from '../core/ctx.ts';
import type { ProcessMonitor } from '../core/processes.ts';
import { run } from '../core/proc.ts';
import { nowIso } from '../db/db.ts';
import { bus } from '../core/bus.ts';

export interface DriveInfo { drive: string; mounted: boolean; freeGb: number | null; totalGb: number | null; belowStopLine: boolean | null }

export class SystemSource implements Adapter {
  id = 'system';
  drives: DriveInfo[] = [];
  private timers: NodeJS.Timeout[] = [];
  private lowState = new Map<string, boolean>();
  private mountState = new Map<string, boolean>();

  private ctx: AppContext;
  private procs: ProcessMonitor;
  constructor(ctx: AppContext, procs: ProcessMonitor) {
    this.ctx = ctx; this.procs = procs;
    ctx.sources.register('system', 'system', 'System health', `Free space via statfs against the configured stop line (${ctx.config.system.diskStopGb} GB; 00_RULES stop condition) and drive mount state.`);
  }

  async start(): Promise<void> {
    this.sample(true);
    this.timers.push(setInterval(() => this.sample(false), 60_000));
  }
  async stop(): Promise<void> { this.timers.forEach(clearInterval); }

  sample(initial: boolean): void {
    const out: DriveInfo[] = [];
    for (const d of this.ctx.config.system.drives) {
      const simulated = d.toUpperCase().startsWith('Z') && this.ctx.config.evidence.simulateUnmounted;
      if (simulated || !existsSync(d)) { out.push({ drive: d, mounted: false, freeGb: null, totalGb: null, belowStopLine: null }); this.transition(d, false, null, initial); continue; }
      try {
        const s = statfsSync(d);
        const free = (s.bavail * s.bsize) / 1024 ** 3;
        const total = (s.blocks * s.bsize) / 1024 ** 3;
        const below = d.toUpperCase().startsWith('C') ? free < this.ctx.config.system.diskStopGb : null;
        out.push({ drive: d, mounted: true, freeGb: +free.toFixed(1), totalGb: +total.toFixed(1), belowStopLine: below });
        this.transition(d, true, below, initial);
      } catch { out.push({ drive: d, mounted: false, freeGb: null, totalGb: null, belowStopLine: null }); }
    }
    this.drives = out;
    const c = out.find((x) => x.drive.toUpperCase().startsWith('C'));
    this.ctx.sources.success('system', out.map((x) => x.mounted ? `${x.drive} ${x.freeGb} GB free` : `${x.drive} unmounted`).join(' · '));
    bus.publish('system', { drives: out });
    void c;
  }

  private transition(drive: string, mounted: boolean, below: boolean | null, initial: boolean): void {
    const prevM = this.mountState.get(drive);
    if (prevM !== undefined && prevM !== mounted) {
      this.ctx.events.emit({ source: 'system', sourceEventId: `mount:${drive}:${mounted}:${Date.now()}`, type: mounted ? 'system.drive_mounted' : 'system.drive_unmounted', occurredAt: nowIso(), title: `${drive} ${mounted ? 'mounted' : 'unmounted'}`, summary: mounted ? null : 'Evidence on this drive stays indexed; new evidence cannot be read until it returns.', severity: mounted ? 'info' : 'warning', status: mounted ? 'completed' : 'active', provenance: 'OBSERVED', payload: { drive } });
    }
    this.mountState.set(drive, mounted);
    if (below === null) return;
    const prev = this.lowState.get(drive);
    if ((prev === undefined && below) || (prev !== undefined && prev !== below)) {
      this.ctx.events.emit({ source: 'system', sourceEventId: `disk:${drive}:${below}:${Math.floor(Date.now() / 3600_000)}`, type: below ? 'system.disk_low' : 'system.disk_ok', occurredAt: nowIso(),
        title: below ? `${drive} below the ${this.ctx.config.system.diskStopGb} GB stop line` : `${drive} back above the stop line`, summary: below ? '00_RULES stop condition: agents must stop, commit what is proven, and report.' : null,
        severity: below ? 'critical' : 'info', status: below ? 'active' : 'completed', provenance: 'OBSERVED', payload: { drive }, quiet: initial && !below });
    }
    this.lowState.set(drive, below);
  }

}
