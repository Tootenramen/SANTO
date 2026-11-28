import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, createWriteStream } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { AppContext } from '../core/ctx.ts';
import type { GitSource } from '../sources/git.ts';
import type { LockSource } from '../sources/locks.ts';
import type { AppSource } from '../sources/app.ts';
import { run } from '../core/proc.ts';
import { sha256 } from '../core/hash.ts';
import { applyBacklogEdit, parseBacklog } from '../parsers/backlog.ts';
import { redactText } from '../core/redact.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { bus } from '../core/bus.ts';
import { log } from '../core/log.ts';
import { resolveTz, localDate } from '../core/insights.ts';

// Gated actions. NOTHING here runs without a plan the DIRECTOR has seen and approved. There is no generic shell:
// every action is an allow-listed kind with validated parameters and a fixed argv. Never: delete project files,
// force-push, rebase, reset, LFS rewrites, pushing/publishing, spending money.

export const PlanRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('backlog.edit'), params: z.object({ itemKey: z.string().min(3).max(200), edit: z.enum(['tick', 'untick', 'note', 'answer_cd']), text: z.string().max(1000).optional() }) }),
  z.object({ kind: z.literal('decisions.export'), params: z.object({ decisionIds: z.array(z.string().max(200)).min(1).max(50) }) }),
  z.object({ kind: z.literal('harness.run'), params: z.object({ harness: z.enum(['verify', 'verify_quick', 'soak']) }) }),
  z.object({ kind: z.literal('hooks.install'), params: z.object({}) }),
  z.object({ kind: z.literal('hooks.uninstall'), params: z.object({}) }),
]);
export type PlanReq = z.infer<typeof PlanRequest>;

export interface Check { name: string; ok: boolean; detail: string }
export interface Plan {
  id: string; kind: string; title: string; description: string; command: string[]; cwd: string | null; diff: string | null; target: string | null;
  checks: Check[]; blocked: string | null; askFirst: string[]; reversible: string; createdAt: string; expiresAt: string; baseSha?: string | null;
}

const HARNESS: Record<string, { script: string; args: string[]; title: string }> = {
  verify: { script: 'Tools/otto_verify.sh', args: [], title: 'Full verification (the one command: build, tests, evidence, one verdict)' },
  verify_quick: { script: 'Tools/otto_verify.sh', args: ['--quick'], title: 'Quick verification (build + fast checks)' },
  soak: { script: 'Tools/otto_soak.sh', args: [], title: 'Soak run (long-running stability check)' },
};

export function unifiedDiff(a: string, b: string, name: string, context = 3): string {
  const A = a.split(/\r?\n/);
  const B = b.split(/\r?\n/);
  // Myers would be nicer; files here are a few hundred lines, so an LCS table is fine and exact.
  const n = A.length;
  const m = B.length;
  if (n * m > 25_000_000) return `--- a/${name}\n+++ b/${name}\n(file too large for an inline diff)`;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) dp[i][k] = A[i] === B[k] ? dp[i + 1][k + 1] + 1 : Math.max(dp[i + 1][k], dp[i][k + 1]);
  const ops: Array<{ t: ' ' | '-' | '+'; s: string; ai: number; bi: number }> = [];
  let i = 0;
  let k = 0;
  while (i < n || k < m) {
    if (i < n && k < m && A[i] === B[k]) { ops.push({ t: ' ', s: A[i], ai: i, bi: k }); i++; k++; }
    else if (k < m && (i >= n || dp[i][k + 1] >= dp[i + 1][k])) { ops.push({ t: '+', s: B[k], ai: i, bi: k }); k++; }
    else { ops.push({ t: '-', s: A[i], ai: i, bi: k }); i++; }
  }
  const out = [`--- a/${name}`, `+++ b/${name}`];
  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].t === ' ') { idx++; continue; }
    const start = Math.max(0, idx - context);
    let end = idx;
    while (end < ops.length) {
      if (ops[end].t !== ' ') { end++; continue; }
      let run2 = 0;
      while (end + run2 < ops.length && ops[end + run2].t === ' ') run2++;
      if (run2 > context * 2 || end + run2 >= ops.length) { end = Math.min(ops.length, end + context); break; }
      end += run2;
    }
    const hunk = ops.slice(start, end);
    const aStart = hunk[0].ai + 1;
    const bStart = hunk[0].bi + 1;
    out.push(`@@ -${aStart},${hunk.filter((h) => h.t !== '+').length} +${bStart},${hunk.filter((h) => h.t !== '-').length} @@`);
    for (const h of hunk) out.push(h.t + h.s);
    idx = end;
  }
  return out.join('\n');
}

export class Actions {
  private running = new Map<number, ChildProcess>();
  private hookSecret: string;
  private root: string;

  private ctx: AppContext;
  private git: GitSource;
  private locks: LockSource;
  private app: AppSource;

  constructor(ctx: AppContext, git: GitSource, locks: LockSource, app: AppSource) {
    this.ctx = ctx; this.git = git; this.locks = locks; this.app = app;
    this.root = ctx.config.project.root;
    const sp = join(ctx.dataDir, 'hook-secret');
    if (!existsSync(sp)) writeFileSync(sp, randomBytes(24).toString('hex'));
    this.hookSecret = readFileSync(sp, 'utf8').trim();
    // anything "running" from a previous process is unknowable now - say so honestly
    ctx.db.run("UPDATE audit_log SET status = 'unknown', output = COALESCE(output,'') || '\n[Mission Control restarted while this was running - outcome unknown]' WHERE status = 'running'");
  }

  hookSecretMatches(s: string): boolean {
    const a = Buffer.from(s);
    const b = Buffer.from(this.hookSecret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private agent(): string { return this.ctx.config.actions.agentName; }
  private bash(): string { return this.ctx.config.actions.bash; }
  private today(): string { return localDate(nowIso(), resolveTz(this.ctx.config.timezone)); }

  private async lockCheck(path: string): Promise<Check> {
    const r = await run(this.bash(), [join(this.root, 'Tools', 'otto_lock.sh'), 'check', path, this.agent()], { cwd: this.root, timeoutMs: 30_000 });
    const out = (r.stdout + r.stderr).trim();
    return { name: `otto_lock.sh check ${path}`, ok: r.code === 0 && !/BLOCKED/.test(out), detail: out || `exit ${r.code}` };
  }

  private buildLockCheck(): Check {
    const lock = this.locks.current.find((l) => l.kind === 'lock' && (l.name === 'build' || l.name === 'editor'));
    return { name: 'build lock free', ok: !lock, detail: lock ? `held by ${lock.holder} (${lock.why ?? ''})` : 'no build lock held' };
  }

  private treeCheck(path: string): Check {
    const e = this.git.tree?.entries.find((x) => x.path === path);
    return { name: `${path} has no uncommitted changes`, ok: !e, detail: e ? `${e.xy} ${e.path} - someone is editing it; refusing to write over uncommitted work` : 'clean in git' };
  }

  async plan(reqRaw: unknown): Promise<Plan> {
    const req = PlanRequest.parse(reqRaw);
    const id = randomBytes(9).toString('hex');
    const base = { id, kind: req.kind, createdAt: nowIso(), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), cwd: this.root, diff: null as string | null, target: null as string | null, askFirst: [] as string[], baseSha: null as string | null };
    let plan: Plan;
    switch (req.kind) {
      case 'backlog.edit': {
        const p = req.params;
        const file = join(this.root, 'BACKLOG.md');
        const before = readFileSync(file, 'utf8');
        const doc = parseBacklog(before);
        const item = doc.items.find((i) => i.key === p.itemKey);
        let after = before;
        let err: string | null = null;
        try { after = applyBacklogEdit(before, { kind: p.edit, itemKey: p.itemKey, text: p.text, date: this.today() }); } catch (e) { err = (e as Error).message; }
        const checks = [this.treeCheck('BACKLOG.md'), await this.lockCheck('BACKLOG.md')];
        const verb = { tick: 'Tick', untick: 'Untick', note: 'Add a note to', answer_cd: 'Answer the [DIRECTOR] decision on' }[p.edit];
        const msg = `BACKLOG: ${verb.toLowerCase()} "${item?.title ?? p.itemKey}" (DIRECTOR, via Mission Control)`;
        plan = {
          ...base, title: `${verb} BACKLOG item: ${item?.title ?? p.itemKey}`, target: 'BACKLOG.md', diff: err ? null : unifiedDiff(before, after, 'BACKLOG.md'), baseSha: sha256(before),
          description: `Writes BACKLOG.md (preserving its ${doc.eol === '\r\n' ? 'CRLF' : 'LF'} line endings), then commits ONLY that path. Checked out as "${this.agent()}" for the duration and checked back in.`,
          command: [
            `bash Tools/otto_lock.sh checkout BACKLOG.md ${this.agent()} "${verb} via Mission Control"`, 'write BACKLOG.md (tmp file + atomic rename)',
            'git add -- BACKLOG.md', `git commit -m "${msg}" -- BACKLOG.md`, `bash Tools/otto_lock.sh checkin BACKLOG.md ${this.agent()}`,
          ],
          checks: [...checks, { name: 'edit applies cleanly', ok: !err, detail: err ?? 'ok' }],
          blocked: err ?? (checks.find((c) => !c.ok)?.detail ?? null), askFirst: [], reversible: 'Yes - a normal git commit; revert it with a new commit. Nothing is deleted.',
        };
        break;
      }
      case 'decisions.export': {
        const rel = this.ctx.config.actions.inboxFile;
        const file = join(this.root, rel);
        const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
        const after = before + this.inboxSection(req.params.decisionIds, before === '');
        const checks = [this.treeCheck(rel), await this.lockCheck(rel)];
        plan = {
          ...base, title: `Export ${req.params.decisionIds.length} DIRECTOR answer(s) to ${rel}`, target: rel, diff: unifiedDiff(before, after, rel), baseSha: sha256(before),
          description: `Appends the DIRECTOR's answers to ${rel} and commits only that file. NOTE: CLAUDE.md does not reference this file yet - agents read it only if told to.`,
          command: [`bash Tools/otto_lock.sh checkout ${rel} ${this.agent()} "decision export"`, `append ${rel}`, `git add -- ${rel}`, `git commit -m "Decisions inbox: DIRECTOR answers via Mission Control" -- ${rel}`, `bash Tools/otto_lock.sh checkin ${rel} ${this.agent()}`],
          checks, blocked: checks.find((c) => !c.ok)?.detail ?? null, askFirst: [], reversible: 'Yes - git commit.',
        };
        break;
      }
      case 'harness.run': {
        const h = HARNESS[req.params.harness];
        const checks: Check[] = [this.buildLockCheck(),
          { name: `no ${this.app.state.label} running`, ok: !this.app.state.running, detail: this.app.state.running ? `pid ${this.app.state.pids.join(',')}` : (this.app.state.configured ? 'none' : 'nothing watched (set watch_processes in Tools/otto_profile.json)') },
          { name: 'no build already running', ok: this.app.state.building === 0, detail: `${this.app.state.building} running` },
          { name: 'script exists', ok: existsSync(join(this.root, h.script)), detail: h.script }];
        plan = {
          ...base, title: h.title, target: h.script, description: 'Runs in the BUILD lane; the script takes and releases the build lock itself. Output is captured to the audit log. Cancel kills the process tree - the script\'s own EXIT trap may not run on a forced kill, so check locks afterwards.',
          command: [`bash ${h.script} ${h.args.join(' ')}`.trim()], checks, blocked: checks.find((c) => !c.ok)?.detail ?? null, askFirst: [], reversible: 'Writes only build output and a new evidence folder on Z:.',
        };
        break;
      }
      case 'hooks.install': case 'hooks.uninstall': {
        const sp = join(homedir(), '.claude', 'settings.json');
        const before = existsSync(sp) ? readFileSync(sp, 'utf8') : '{}';
        let after = before;
        let err: string | null = null;
        try { after = this.hooksSettings(before, req.kind === 'hooks.install'); } catch (e) { err = `settings.json is not valid JSON: ${(e as Error).message}`; }
        plan = {
          ...base, title: req.kind === 'hooks.install' ? 'Install Claude Code hooks (deeper agent feed)' : 'Remove Mission Control hooks from Claude Code', target: sp, diff: err ? null : unifiedDiff(before, after, '.claude/settings.json'), baseSha: sha256(before),
          description: 'Edits your Claude Code user settings. The hook is a tiny Node script with a 2 s timeout that POSTs tool name, session id, cwd and file path to 127.0.0.1 and ALWAYS exits 0 (fail-open) - it can never block or slow a session. Takes effect for sessions started afterwards. A backup of settings.json is written first.',
          command: [`backup ${sp} -> ${sp}.ottomc-backup`, `write ${sp}`], checks: [{ name: 'settings.json parses', ok: !err, detail: err ?? 'ok' }], blocked: err, askFirst: [], reversible: 'Yes - run "Remove hooks", or restore the .ottomc-backup copy.',
        };
        break;
      }
    }
    this.ctx.db.run('INSERT INTO action_plans (id, created_at, kind, params_json, plan_json, status, expires_at) VALUES (?,?,?,?,?,?,?)', plan.id, plan.createdAt, plan.kind, j(req.params), j(plan), 'planned', plan.expiresAt);
    return plan;
  }

  async approve(planId: string, confirm: string): Promise<{ auditId: number; status: string }> {
    const row = this.ctx.db.get<{ plan_json: string; params_json: string; status: string; expires_at: string; kind: string }>('SELECT * FROM action_plans WHERE id = ?', planId);
    if (!row) throw new Error('plan not found');
    if (row.status !== 'planned') throw new Error(`plan already ${row.status}`);
    if (Date.parse(row.expires_at) < Date.now()) throw new Error('plan expired - review it again');
    if (confirm !== planId.slice(0, 6)) throw new Error('confirmation code does not match');
    const plan = pj<Plan>(row.plan_json, null as never);
    const params = pj<Record<string, unknown>>(row.params_json, {});
    if (plan.blocked) throw new Error(`plan is blocked: ${plan.blocked}`);
    this.ctx.db.run("UPDATE action_plans SET status = 'approved' WHERE id = ?", planId);
    const audit = this.ctx.db.run('INSERT INTO audit_log (at, action, target, command, status, approved_at, detail_json) VALUES (?,?,?,?,?,?,?)', nowIso(), plan.kind, plan.target, plan.command.join('\n'), 'running', nowIso(), j({ planId, params, diff: plan.diff }));
    const auditId = Number(audit.lastInsertRowid);
    this.ctx.db.run('UPDATE action_plans SET audit_id = ? WHERE id = ?', auditId, planId);
    bus.publish('action', { auditId, status: 'running' });
    const finish = (status: string, output: string, extra: { exit?: number | null; commit?: string | null } = {}) => {
      this.ctx.db.run('UPDATE audit_log SET status = ?, finished_at = ?, output = ?, exit_code = ?, commit_hash = ? WHERE id = ?', status, nowIso(), redactText(output).slice(-200_000), extra.exit ?? null, extra.commit ?? null, auditId);
      bus.publish('action', { auditId, status });
      this.ctx.events.emit({ source: 'actions', sourceEventId: `audit:${auditId}:${status}`, type: `action.${status}`, occurredAt: nowIso(), actor: 'DIRECTOR (Mission Control)', title: `${plan.title} — ${status}`, summary: extra.commit ? `commit ${extra.commit}` : null, severity: status === 'succeeded' ? 'notice' : 'warning', status: status === 'succeeded' ? 'completed' : 'failed', provenance: 'OBSERVED', payload: { auditId, kind: plan.kind, commit: extra.commit ?? null }, ref: extra.commit ? { commit: extra.commit } : null });
    };
    try {
      switch (plan.kind) {
        case 'backlog.edit': {
          const p = params as { itemKey: string; edit: 'tick' | 'untick' | 'note' | 'answer_cd'; text?: string };
          const r = await this.writeAndCommit('BACKLOG.md', plan.baseSha ?? null, (before) => applyBacklogEdit(before, { kind: p.edit, itemKey: p.itemKey, text: p.text, date: this.today() }), plan.command[3].replace(/^git commit -m "|" -- BACKLOG\.md$/g, ''));
          finish(r.ok ? 'succeeded' : 'failed', r.output, { commit: r.commit });
          break;
        }
        case 'decisions.export': {
          const rel = this.ctx.config.actions.inboxFile;
          const ids = (params as { decisionIds: string[] }).decisionIds;
          const r = await this.writeAndCommit(rel, plan.baseSha ?? null, (before) => before + this.inboxSection(ids, before === ''), 'Decisions inbox: DIRECTOR answers via Mission Control');
          if (r.ok && r.commit) for (const id of ids) this.ctx.db.run("UPDATE decision_answers SET exported_commit = ?, exported_at = ? WHERE decision_id = ? AND exported_commit IS NULL", r.commit, nowIso(), id);
          finish(r.ok ? 'succeeded' : 'failed', r.output, { commit: r.commit });
          break;
        }
        case 'harness.run': {
          const hh = HARNESS[(params as { harness: string }).harness];
          const argv = [hh.script, ...hh.args];
          this.spawnLogged(auditId, argv, finish);
          break;
        }
        case 'hooks.install': case 'hooks.uninstall': {
          const sp = join(homedir(), '.claude', 'settings.json');
          const before = existsSync(sp) ? readFileSync(sp, 'utf8') : '{}';
          if (plan.baseSha && sha256(before) !== plan.baseSha) throw new Error('settings.json changed since the plan was shown - review again');
          if (existsSync(sp)) writeFileSync(`${sp}.ottomc-backup`, before);
          const after = this.hooksSettings(before, plan.kind === 'hooks.install');
          writeFileSync(`${sp}.tmp`, after);
          renameSync(`${sp}.tmp`, sp);
          finish('succeeded', `wrote ${sp} (backup at ${sp}.ottomc-backup)`);
          break;
        }
      }
    } catch (e) {
      finish('failed', (e as Error).message);
    }
    const st = this.ctx.db.get<{ status: string }>('SELECT status FROM audit_log WHERE id = ?', auditId)!;
    return { auditId, status: st.status };
  }

  /** Lock, write atomically, commit ONLY this path, check in. Refuses if the file changed since the plan. */
  private async writeAndCommit(rel: string, baseSha: string | null, transform: (before: string) => string, message: string): Promise<{ ok: boolean; output: string; commit: string | null }> {
    const out: string[] = [];
    const lockSh = join(this.root, 'Tools', 'otto_lock.sh');
    const co = await run(this.bash(), [lockSh, 'checkout', rel, this.agent(), 'Mission Control write-back'], { cwd: this.root, timeoutMs: 30_000 });
    out.push(`$ otto_lock.sh checkout ${rel}\n${co.stdout}${co.stderr}`);
    if (co.code !== 0) return { ok: false, output: out.join('\n'), commit: null };
    let commit: string | null = null;
    let ok = false;
    try {
      const file = join(this.root, rel);
      const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
      if (baseSha && sha256(before) !== baseSha) throw new Error(`${rel} changed since you reviewed the diff - nothing written. Review the new diff.`);
      const dirty = await this.git.git(['status', '--porcelain', '--', rel]);
      if (dirty.stdout.trim()) throw new Error(`${rel} has uncommitted changes (${dirty.stdout.trim()}) - refusing to commit someone else's work`);
      const after = transform(before);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.ottomc.tmp`, after);
      renameSync(`${file}.ottomc.tmp`, file);
      out.push(`wrote ${rel} (${Buffer.byteLength(after)} bytes)`);
      const add = await this.git.git(['add', '--', rel]);
      out.push(`$ git add -- ${rel}\n${add.stdout}${add.stderr}`);
      let cm = await this.git.git(['commit', '-m', message, '--', rel]);
      if (cm.code !== 0 && /index\.lock/.test(cm.stderr)) { await new Promise((r) => setTimeout(r, 3000)); cm = await this.git.git(['commit', '-m', message, '--', rel]); }
      out.push(`$ git commit -m "${message}" -- ${rel}\n${cm.stdout}${cm.stderr}`);
      if (cm.code !== 0) throw new Error(`git commit failed (exit ${cm.code})`);
      commit = (await this.git.git(['rev-parse', 'HEAD'])).stdout.trim();
      out.push(`commit ${commit}`);
      ok = true;
      void this.git.refreshAll(false);
    } catch (e) {
      out.push(`ERROR: ${(e as Error).message}`);
    } finally {
      const ci = await run(this.bash(), [lockSh, 'checkin', rel, this.agent()], { cwd: this.root, timeoutMs: 30_000 });
      out.push(`$ otto_lock.sh checkin ${rel}\n${ci.stdout}${ci.stderr}`);
    }
    return { ok, output: out.join('\n'), commit };
  }

  private spawnLogged(auditId: number, argv: string[], finish: (status: string, output: string, extra?: { exit?: number | null }) => void): void {
    const logFile = join(this.ctx.dataDir, 'logs', `action-${auditId}.log`);
    const stream = createWriteStream(logFile);
    const child = spawn(this.bash(), argv, { cwd: this.root, env: { ...process.env, OTTO_AGENT: this.agent() }, windowsHide: true, shell: false });
    this.running.set(auditId, child);
    let tail = '';
    const onData = (c: Buffer) => { stream.write(c); tail = (tail + c.toString('utf8')).slice(-100_000); };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => {
      stream.end();
      this.running.delete(auditId);
      const cancelled = this.ctx.db.get<{ status: string }>('SELECT status FROM audit_log WHERE id = ?', auditId)?.status === 'cancelling';
      finish(cancelled ? 'cancelled' : code === 0 ? 'succeeded' : 'failed', tail, { exit: code });
    });
  }

  async cancel(auditId: number): Promise<string> {
    const child = this.running.get(auditId);
    if (!child?.pid) return 'not running (nothing to cancel)';
    this.ctx.db.run("UPDATE audit_log SET status = 'cancelling' WHERE id = ?", auditId);
    const r = await run('taskkill', ['/PID', String(child.pid), '/T', '/F'], { timeoutMs: 20_000 });
    return `taskkill exit ${r.code}: ${(r.stdout + r.stderr).trim()} - check locks: a forced kill can skip the script's EXIT trap`;
  }

  private inboxSection(ids: string[], fresh: boolean): string {
    const lines: string[] = [];
    if (fresh) lines.push('# DECISIONS_INBOX.md — answers from the Director', '', '> Written by Mission Control, one section per export. Each answer names the decision it answers and', '> where that decision was raised. Newest at the bottom.', '');
    lines.push(`## ${this.today()} — exported ${nowIso()}`, '');
    for (const id of ids) {
      const d = this.ctx.db.get<{ question: string; source_ref_json: string; recommendation: string | null }>('SELECT question, source_ref_json, recommendation FROM decisions WHERE id = ?', id);
      const a = this.ctx.db.get<{ answer: string; rationale: string | null; at: string }>('SELECT answer, rationale, at FROM decision_answers WHERE decision_id = ? ORDER BY at DESC LIMIT 1', id);
      if (!d || !a) continue;
      const ref = pj<{ file?: string; line?: number }>(d.source_ref_json, {});
      lines.push(`- **${d.question.replace(/\s+/g, ' ')}**`, `  - Answer: **${a.answer.replace(/\s+/g, ' ')}**${a.rationale ? ` — ${a.rationale.replace(/\s+/g, ' ')}` : ''}`,
        `  - Raised in: \`${ref.file ?? '?'}${ref.line ? `:${ref.line}` : ''}\` (id \`${id}\`)${d.recommendation ? ` · agent recommended: ${d.recommendation}` : ''}`, `  - Answered: ${a.at}`);
    }
    lines.push('');
    return lines.join('\n');
  }

  hookCommand(): string {
    const script = fileURLToPath(new URL('../../scripts/claude-hook.mjs', import.meta.url));
    return `node "${script}"`;
  }

  private hooksSettings(before: string, install: boolean): string {
    const o = JSON.parse(before || '{}') as Record<string, any>;
    const cmd = this.hookCommand();
    o.hooks = o.hooks ?? {};
    for (const ev of ['SessionStart', 'PostToolUse', 'Stop', 'SubagentStop']) {
      const arr: any[] = (o.hooks[ev] ?? []).filter((g: any) => !(g.hooks ?? []).some((h: any) => String(h.command ?? '').includes('claude-hook.mjs')));
      if (install) arr.push({ ...(ev === 'PostToolUse' ? { matcher: '*' } : {}), hooks: [{ type: 'command', command: cmd, timeout: 5 }] });
      if (arr.length) o.hooks[ev] = arr; else delete o.hooks[ev];
    }
    if (!Object.keys(o.hooks).length) delete o.hooks;
    return JSON.stringify(o, null, 2) + '\n';
  }

  hooksInstalled(): boolean {
    const sp = join(homedir(), '.claude', 'settings.json');
    try { return readFileSync(sp, 'utf8').includes('claude-hook.mjs'); } catch { return false; }
  }

  /** Store a hook delivery. Fail-open on the sender side; validated and redacted here. */
  ingestHook(body: unknown): { ok: boolean } {
    const b = z.object({ hook_event_name: z.string().max(60), session_id: z.string().max(100).optional(), cwd: z.string().max(500).optional(), tool_name: z.string().max(100).optional(), tool_input: z.record(z.string(), z.unknown()).optional(), stop_hook_active: z.boolean().optional() }).passthrough().parse(body);
    const target = (b.tool_input?.file_path ?? b.tool_input?.path ?? null) as string | null;
    const cmd = (b.tool_input?.command ?? null) as string | null;
    this.ctx.events.emit({
      source: 'claude-hooks', sourceEventId: `${b.session_id}:${b.hook_event_name}:${nowIso()}:${randomBytes(3).toString('hex')}`, type: `claude.hook.${b.hook_event_name}`, occurredAt: nowIso(), actor: 'OTTO',
      title: `${b.hook_event_name}${b.tool_name ? ` ${b.tool_name}` : ''}${target ? ` ${String(target).slice(0, 160)}` : ''}`, summary: cmd && this.ctx.config.claude.sessionMode !== 'metadata' ? redactText(String(cmd)).slice(0, 300) : null,
      severity: 'info', status: b.hook_event_name === 'Stop' ? 'completed' : 'active', provenance: 'OBSERVED', sensitivity: cmd ? 'sensitive' : 'normal',
      payload: { sessionId: b.session_id, cwd: b.cwd, tool: b.tool_name, target, label: 'hook-reported' }, workstream: 'Agents',
    });
    return { ok: true };
  }

  audit(limit = 100) { return this.ctx.db.all('SELECT id, at, action, target, command, status, approved_at, finished_at, exit_code, commit_hash FROM audit_log ORDER BY id DESC LIMIT ?', limit); }
  auditDetail(id: number) { return this.ctx.db.get('SELECT * FROM audit_log WHERE id = ?', id); }
}

export { log };
