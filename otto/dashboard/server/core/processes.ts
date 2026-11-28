import { run } from './proc.ts';
import { bus } from './bus.ts';

export interface ProcInfo { name: string; pid: number; memKb: number }

/**
 * One shared `tasklist` poll for every adapter (the watched app, its build, Claude Code processes).
 * tasklist needs no admin rights and takes no locks. Interval adapts: faster while a Claude Code session is running.
 */
export class ProcessMonitor {
  snapshot: ProcInfo[] = [];
  at = 0;
  ok = false;
  error: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private listeners: Array<(p: ProcInfo[], prev: ProcInfo[]) => void> = [];

  onChange(fn: (p: ProcInfo[], prev: ProcInfo[]) => void): void { this.listeners.push(fn); }

  async start(): Promise<void> {
    await this.poll();
    const loop = async () => {
      await this.poll();
      const busy = this.snapshot.some((p) => /^claude(?:-code)?\.exe$/i.test(p.name));
      // every spawn costs native CPU: poll slowly while nothing is working, faster only while a session is
      this.timer = setTimeout(loop, busy ? 5000 : 15000);
    };
    this.timer = setTimeout(loop, 4000);
  }
  stop(): void { if (this.timer) clearTimeout(this.timer); }

  async poll(): Promise<void> {
    const r = await run('tasklist', ['/FO', 'CSV', '/NH'], { timeoutMs: 15_000 });
    if (r.code !== 0) { this.ok = false; this.error = r.stderr.slice(0, 200) || `tasklist exit ${r.code}`; return; }
    const prev = this.snapshot;
    this.snapshot = parseTasklist(r.stdout);
    this.at = Date.now();
    this.ok = true;
    this.error = null;
    for (const l of this.listeners) { try { l(this.snapshot, prev); } catch { /* ignore */ } }
    bus.publish('system', { processesAt: this.at });
  }

  byName(re: RegExp): ProcInfo[] { return this.snapshot.filter((p) => re.test(p.name)); }
  alive(pid: number): boolean { return this.snapshot.some((p) => p.pid === pid); }
}

/**
 * Command lines for specific pids (Win32_Process via PowerShell - tasklist /FO CSV never exposes them).
 * A shared installed tool means the same executable name can belong to several projects on one machine; matching by name
 * alone would attribute another project's process to this one. Call it only for the small set of already-matched pids,
 * never for the whole process list, so the cost stays tiny even though Win32_Process itself is expensive machine-wide.
 */
export async function getProcessCommandLines(pids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (pids.length === 0) return out;
  const filter = pids.map((p) => `ProcessId=${p}`).join(' or ');
  const script = `Get-CimInstance Win32_Process -Filter "${filter}" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeoutMs: 8000 });
  if (r.code !== 0 || !r.stdout.trim()) return out;
  try {
    const parsed = JSON.parse(r.stdout);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of rows) if (row && typeof row.ProcessId === 'number') out.set(row.ProcessId, row.CommandLine ?? '');
  } catch { /* leave out empty - callers treat unknown cmdline as "don't attribute" */ }
  return out;
}

export function parseTasklist(csv: string): ProcInfo[] {
  const out: ProcInfo[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]);
    if (cells.length < 5) continue;
    const pid = Number(cells[1]);
    const mem = Number(cells[4].replace(/[^\d]/g, ''));
    if (!Number.isFinite(pid)) continue;
    out.push({ name: cells[0], pid, memKb: mem });
  }
  return out;
}
