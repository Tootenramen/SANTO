import { spawn, type ChildProcess } from 'node:child_process';
import { setPriority, constants } from 'node:os';

export interface ProcResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; ms: number; truncated: boolean }

/**
 * Run a process WITHOUT a shell (no injection surface), hidden, at below-normal priority so collection never
 * competes with a build, the app or a verification run. Output is capped.
 */
export function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number; maxBytes?: number; env?: NodeJS.ProcessEnv; lowPriority?: boolean; input?: string; onSpawn?: (c: ChildProcess) => void } = {}): Promise<ProcResult> {
  const t0 = Date.now();
  const max = opts.maxBytes ?? 32 * 1024 * 1024;
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String(e), timedOut: false, ms: 0, truncated: false });
      return;
    }
    if (opts.lowPriority !== false && child.pid) { try { setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* process may have exited */ } }
    opts.onSpawn?.(child);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outN = 0;
    let errN = 0;
    let truncated = false;
    child.stdout!.on('data', (c: Buffer) => { if (outN < max) { out.push(c); outN += c.length; } else truncated = true; });
    child.stderr!.on('data', (c: Buffer) => { if (errN < 1024 * 1024) { err.push(c); errN += c.length; } });
    let timedOut = false;
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* ignore */ } }, opts.timeoutMs) : null;
    child.on('error', (e) => { err.push(Buffer.from(String(e))); });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut, ms: Date.now() - t0, truncated });
    });
    if (opts.input !== undefined) child.stdin!.end(opts.input); else child.stdin!.end();
  });
}

/** Lower this process's own priority: the service is a lens and must never slow the editor or a build. */
export function lowerOwnPriority(): void {
  try { setPriority(process.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not fatal */ }
}
