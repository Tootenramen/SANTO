// PAR-9 end-user tasks: a run asks a person OUTSIDE the console (the user whose sign-in looked odd, a manager) a typed question
// through a one-time link, and a later `wait {task}` step resumes the run with the answer. Rules:
//   * The link is a capability: 24 random bytes, only its sha256 is stored, compared in constant time. It travels in the URL
//     FRAGMENT (#t=...), which browsers never send to servers or proxies, and it is masked in every run record.
//   * The answer comes from an untrusted party: validated against the step's closed schema (<= 16 KB), answered once, never an
//     approval (it cannot satisfy the taint rule), and the page renders the title/message as text only.
//   * Tasks expire (default 24 h, max 7 d); an expired or answered task reveals nothing.
import type { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { validate } from "../packs/schema.ts";
import type { Schema } from "../packs/schema.ts";

export const TASK_LIMITS = { answerBytes: 16_384, defaultTtlS: 86_400, maxTtlS: 7 * 86_400, titleChars: 200, messageChars: 4_000 };

export const TASKS_SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, step_id TEXT NOT NULL, token_sha256 TEXT NOT NULL,
  title TEXT NOT NULL, message TEXT NOT NULL, form_json TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, answered_at INTEGER, answer_json TEXT);
CREATE INDEX IF NOT EXISTS tasks_run ON tasks(run_id);`;

type AuditLike = { append(actor: string, action: string, data: unknown): unknown };
export type TaskView = { title: string; message: string; form: Schema; expires_at: number };
export type TaskRow = { id: string; run_id: string; step_id: string; status: string; expires_at: number; answered_at: number | null; answer: unknown };

/**
 * Masks task tokens wherever a link was copied: plain, JSON-escaped, percent- or form-encoded (pack URLs, urlencode(), SMS
 * bodies), double-encoded, any hex case. Defense in depth: the engine also masks each token VALUE in every run record.
 */
export function maskTaskLinks(s: string): string {
  return s.replace(/((?:\/|%(?:25)?2F)task(?:\/|%(?:25)?2F)tsk_[a-f0-9]{16}(?:#|%(?:25)?23|\\u0023)t(?:=|%(?:25)?3D))[A-Za-z0-9_-]{8,}/gi, "$1[masked]");
}

const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export class Tasks {
  db: DatabaseSync; audit: AuditLike; now: () => number;
  constructor(db: DatabaseSync, audit: AuditLike, now: () => number = Date.now) {
    this.db = db; this.audit = audit; this.now = now; db.exec(TASKS_SCHEMA);
    const cols = new Set((db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[]).map((c) => c.name));
    if (!cols.has("remind_at")) db.exec("ALTER TABLE tasks ADD COLUMN remind_at INTEGER");
    if (!cols.has("reminded_at")) db.exec("ALTER TABLE tasks ADD COLUMN reminded_at INTEGER");
  }

  create(o: { run_id: string; step_id: string; title: string; message: string; form: Schema; ttl_s?: number; remind_after_s?: number }): { task_id: string; token: string; path: string; expires_at: number } {
    const id = `tsk_${randomBytes(8).toString("hex")}`, token = randomBytes(24).toString("base64url");
    const ttl = Math.min(Math.max(1, Math.round(o.ttl_s ?? TASK_LIMITS.defaultTtlS)), TASK_LIMITS.maxTtlS);
    const exp = this.now() + ttl * 1000;
    this.db.prepare("INSERT INTO tasks(id,run_id,step_id,token_sha256,title,message,form_json,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(id, o.run_id, o.step_id, sha(token), o.title.slice(0, TASK_LIMITS.titleChars), o.message.slice(0, TASK_LIMITS.messageChars), JSON.stringify(o.form), "pending", this.now(), exp);
    const remindAt = o.remind_after_s ? this.now() + o.remind_after_s * 1000 : null;
    if (remindAt !== null && remindAt < exp) this.db.prepare("UPDATE tasks SET remind_at=? WHERE id=?").run(remindAt, id);
    this.audit.append("engine", "task.created", { task: id, run: o.run_id, step: o.step_id, expires_at: exp });
    return { task_id: id, token, path: `/task/${id}#t=${token}`, expires_at: exp };
  }

  /** The row only if the token matches and the task is still open; every other case is indistinguishable (undefined). */
  private open(id: string, token: unknown): Record<string, unknown> | undefined {
    if (!/^tsk_[a-f0-9]{16}$/.test(id) || typeof token !== "string" || token.length < 16 || token.length > 64) return undefined;
    const r = this.db.prepare("SELECT * FROM tasks WHERE id=?").get(id) as Record<string, unknown> | undefined;
    if (!r) return undefined;
    const ok = timingSafeEqual(Buffer.from(sha(token), "hex"), Buffer.from(r.token_sha256 as string, "hex"));
    if (!ok || r.status !== "pending" || (r.expires_at as number) <= this.now()) return undefined;
    return r;
  }

  view(id: string, token: unknown): TaskView | undefined {
    const r = this.open(id, token);
    return r ? { title: r.title as string, message: r.message as string, form: JSON.parse(r.form_json as string), expires_at: r.expires_at as number } : undefined;
  }

  /** Validate and record the answer (once). Returns the run to resume, or why not. */
  answer(id: string, token: unknown, answer: unknown): { ok: true; run_id: string; step_id: string } | { ok: false; error: "not_found" | "invalid"; errors?: string[] } {
    const r = this.open(id, token);
    if (!r) return { ok: false, error: "not_found" };
    const json = JSON.stringify(answer ?? {});
    if (json.length > TASK_LIMITS.answerBytes) return { ok: false, error: "invalid", errors: [`answer larger than ${TASK_LIMITS.answerBytes} bytes`] };
    const errors = validate(answer ?? {}, { ...(JSON.parse(r.form_json as string) as Schema), additionalProperties: false }, "answer");
    if (errors.length) return { ok: false, error: "invalid", errors: errors.slice(0, 20) };
    // status guard: two racing submissions cannot both answer.
    if (this.db.prepare("UPDATE tasks SET status='answered', answered_at=?, answer_json=? WHERE id=? AND status='pending'").run(this.now(), json, id).changes === 0) return { ok: false, error: "not_found" };
    this.audit.append("external", "task.answered", { task: id, run: r.run_id, bytes: json.length });
    return { ok: true, run_id: r.run_id as string, step_id: r.step_id as string };
  }

  /** Open tasks whose single reminder is due, each CLAIMED (so two ticks never send the same reminder twice). */
  claimDueReminders(): { id: string; run_id: string; step_id: string }[] {
    const t = this.now();
    const due = this.db.prepare("SELECT id, run_id, step_id FROM tasks WHERE status='pending' AND remind_at IS NOT NULL AND remind_at<=? AND reminded_at IS NULL AND expires_at>?").all(t, t) as { id: string; run_id: string; step_id: string }[];
    return due.filter((d) => this.db.prepare("UPDATE tasks SET reminded_at=? WHERE id=? AND reminded_at IS NULL").run(t, d.id).changes === 1);
  }

  /** An operator withdraws an open task (wrong person, incident closed): its link stops working at once. */
  cancel(id: string, by: string): { ok: true; run_id: string } | { ok: false } {
    const r = this.db.prepare("SELECT run_id FROM tasks WHERE id=? AND status='pending'").get(id) as { run_id: string } | undefined;
    if (!r || this.db.prepare("UPDATE tasks SET status='cancelled', answered_at=? WHERE id=? AND status='pending'").run(this.now(), id).changes === 0) return { ok: false };
    this.audit.append(`user:${by}`, "task.cancelled", { task: id, run: r.run_id });
    return { ok: true, run_id: r.run_id };
  }

  /** A run's tasks for the console: status and times, never the token or its hash. */
  list(runId: string): TaskRow[] {
    return (this.db.prepare("SELECT id FROM tasks WHERE run_id=? ORDER BY created_at").all(runId) as { id: string }[]).map((r) => this.get(r.id)!);
  }

  get(id: string): TaskRow | undefined {
    const r = this.db.prepare("SELECT id,run_id,step_id,status,expires_at,answered_at,answer_json FROM tasks WHERE id=?").get(id) as Record<string, unknown> | undefined;
    if (!r) return undefined;
    const expired = r.status === "pending" && (r.expires_at as number) <= this.now();
    return { id: r.id as string, run_id: r.run_id as string, step_id: r.step_id as string, status: expired ? "expired" : r.status as string, expires_at: r.expires_at as number, answered_at: (r.answered_at as number | null) ?? null, answer: r.answer_json ? JSON.parse(r.answer_json as string) : null };
  }
}
