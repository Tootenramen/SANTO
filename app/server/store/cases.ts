// Case management (CORE-5). A case has a status lifecycle, an assignee, an SLA deadline from its severity, links (events,
// runs, other cases), evidence pinned BY EVENT HASH (so it proves which immutable raw bytes it refers to), comments and a
// merge. Every change is a timeline row AND an audit entry. Timeline rows are append-only.
import type { DatabaseSync } from "node:sqlite";
import { id } from "./db.ts";
import type { Audit } from "./db.ts";

export const CASE_STATUSES = ["open", "triage", "in_progress", "resolved", "closed", "merged"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];
export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
/** Time to resolve, by severity. Pinned by tests; change deliberately. */
export const SLA_MS: Record<string, number> = { critical: 4 * 3600_000, high: 24 * 3600_000, medium: 3 * 24 * 3600_000, low: 7 * 24 * 3600_000 };
const NEXT: Record<CaseStatus, CaseStatus[]> = {
  open: ["triage", "in_progress", "resolved", "closed"], triage: ["in_progress", "resolved", "closed"], in_progress: ["triage", "resolved", "closed"],
  resolved: ["in_progress", "closed"], closed: ["in_progress"], merged: [],
};
export type CaseRow = { id: string; title: string; severity: string; status: string; tags_json: string; assignee: string | null; sla_due_at: number | null; merged_into: string | null; [k: string]: unknown };
const ACTOR_RE =/[|\x00-\x1f\x7f]/g;

export class CaseError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export class Cases {
  db: DatabaseSync; audit: Audit; now: () => number;
  constructor(db: DatabaseSync, audit: Audit, now: () => number = Date.now) {
    this.db = db; this.audit = audit; this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS case_timeline (seq INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT NOT NULL, ts INTEGER NOT NULL,
        kind TEXT NOT NULL, actor TEXT NOT NULL, data_json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS case_timeline_case ON case_timeline(case_id, seq);
      CREATE TABLE IF NOT EXISTS case_links (case_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, sha256 TEXT, note TEXT, at INTEGER NOT NULL, PRIMARY KEY (case_id, kind, ref));`);
    const cols = new Set((db.prepare("PRAGMA table_info(cases)").all() as { name: string }[]).map((c) => c.name));
    for (const [c, t] of [["assignee", "TEXT"], ["sla_due_at", "INTEGER"], ["updated_at", "INTEGER"], ["merged_into", "TEXT"], ["sla_breached_at", "INTEGER"], ["resolved_at", "INTEGER"], ["corr_key", "TEXT"], ["escalations", "INTEGER"]] as const)
      if (!cols.has(c)) db.exec(`ALTER TABLE cases ADD COLUMN ${c} ${t}`);
    // Read on every heartbeat (SLA) and every correlated case step.
    db.exec("CREATE INDEX IF NOT EXISTS cases_status ON cases(status, sla_due_at)");
    db.exec("CREATE INDEX IF NOT EXISTS cases_corr ON cases(corr_key, created_at)");
    db.exec("CREATE INDEX IF NOT EXISTS cases_created ON cases(created_at)");
    db.exec("CREATE INDEX IF NOT EXISTS case_links_ref ON case_links(ref, kind)"); // "which cases did this run open or join"
  }

  private actor(a: string) { return a.replace(ACTOR_RE, "_").slice(0, 60) || "operator"; }
  private row(caseId: string): CaseRow {
    const r = this.db.prepare("SELECT * FROM cases WHERE id=?").get(caseId) as CaseRow | undefined;
    if (!r) throw new CaseError("not_found", `no case ${caseId}`);
    return r;
  }
  private log(caseId: string, kind: string, actor: string, data: Record<string, unknown>) {
    this.db.prepare("INSERT INTO case_timeline(case_id,ts,kind,actor,data_json) VALUES(?,?,?,?,?)").run(caseId, this.now(), kind, actor, JSON.stringify(data));
    this.db.prepare("UPDATE cases SET updated_at=? WHERE id=?").run(this.now(), caseId);
    this.audit.append(actor === "engine" ? "engine" : `human:${actor}`, `case.${kind}`, { case: caseId, ...data });
  }
  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  create(a: { title: string; severity?: string; tags?: string[]; event_id?: string; run_id?: string; actor?: string }): string {
    const severity = (SEVERITIES as readonly string[]).includes(a.severity ?? "") ? a.severity! : "medium";
    const cid = id("case");
    const actor = a.actor ? this.actor(a.actor) : "engine";
    return this.tx(() => {
      this.db.prepare("INSERT INTO cases(id,title,severity,status,tags_json,event_id,run_id,created_at,updated_at,sla_due_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
        .run(cid, a.title.slice(0, 200), severity, "open", JSON.stringify((a.tags ?? []).slice(0, 10)), a.event_id ?? null, a.run_id ?? null, this.now(), this.now(), this.now() + SLA_MS[severity]!);
      this.log(cid, "created", actor, { severity, run: a.run_id, event: a.event_id });
      if (a.event_id) this.linkEvidenceIn(cid, a.event_id, "triggering event", actor);
      if (a.run_id) this.db.prepare("INSERT OR IGNORE INTO case_links(case_id,kind,ref,at) VALUES(?,?,?,?)").run(cid, "run", a.run_id, this.now());
      return cid;
    });
  }

  comment(caseId: string, text: string, actor: string) {
    const r = this.row(caseId);
    if (r.status === "merged") throw new CaseError("merged", `case ${caseId} was merged into ${r.merged_into}`);
    const t = String(text).slice(0, 10_000);
    if (!t.trim()) throw new CaseError("invalid", "empty comment");
    this.tx(() => this.log(caseId, "comment", this.actor(actor), { text: t }));
  }

  assign(caseId: string, assignee: string | null, actor: string) {
    const r = this.row(caseId);
    if (r.status === "merged") throw new CaseError("merged", `case ${caseId} was merged`);
    const who = assignee === null ? null : this.actor(assignee);
    this.tx(() => { this.db.prepare("UPDATE cases SET assignee=? WHERE id=?").run(who, caseId); this.log(caseId, "assigned", this.actor(actor), { from: r.assignee ?? null, to: who }); });
  }

  /**
   * Escalate an unresolved case: severity goes up one step (critical stays critical), the SLA window re-arms to the new
   * severity if that is sooner, and the case may be handed to someone else. A reason is required; the human who escalates is
   * the actor. Never automatic: nothing escalates itself (SLA breach only marks the case).
   */
  escalate(caseId: string, actor: string, a: { to?: string | null; reason: string }) {
    const r = this.row(caseId);
    if (!["open", "triage", "in_progress"].includes(r.status)) throw new CaseError("transition", `cannot escalate a ${r.status} case`);
    const reason = String(a.reason ?? "").trim().slice(0, 500);
    if (!reason) throw new CaseError("invalid", "an escalation needs a reason");
    const who = a.to ? this.actor(a.to) : null;
    const sevs = SEVERITIES as readonly string[];
    const to = sevs[Math.min(sevs.length - 1, Math.max(0, sevs.indexOf(r.severity)) + 1)]!;
    const due = Math.min(r.sla_due_at ?? Infinity, this.now() + SLA_MS[to]!);
    this.tx(() => {
      this.db.prepare("UPDATE cases SET severity=?, sla_due_at=?, assignee=COALESCE(?, assignee), escalations=COALESCE(escalations,0)+1, updated_at=? WHERE id=?").run(to, due, who, this.now(), caseId);
      this.log(caseId, "escalated", this.actor(actor), { severity_from: r.severity, severity_to: to, assignee_to: who ?? undefined, reason });
    });
  }

  /**
   * The working queue: unresolved cases with live SLA clocks computed from the injected clock (never stored, so they cannot
   * go stale). Breached first, then soonest due. sla_state: breached | at_risk (under a quarter of the window left) | ok.
   * assignee "none" = unassigned only; "any" or undefined = everyone.
   */
  queue(f: { assignee?: string; limit?: number } = {}) {
    const rows = this.db.prepare("SELECT id, title, severity, status, assignee, sla_due_at, sla_breached_at, created_at, COALESCE(escalations,0) AS escalations FROM cases WHERE status IN ('open','triage','in_progress') ORDER BY created_at").all() as
      { id: string; title: string; severity: string; status: string; assignee: string | null; sla_due_at: number | null; sla_breached_at: number | null; created_at: number; escalations: number }[];
    const now = this.now();
    const out = rows
      .filter((c) => !f.assignee || f.assignee === "any" ? true : f.assignee === "none" ? c.assignee === null : c.assignee === f.assignee)
      .map((c) => {
        const remaining = c.sla_due_at === null ? null : c.sla_due_at - now;
        const window = SLA_MS[c.severity] ?? SLA_MS.medium!;
        const sla_state = remaining === null ? "ok" : remaining <= 0 ? "breached" : remaining < window / 4 ? "at_risk" : "ok";
        return { ...c, sla_remaining_ms: remaining, sla_state };
      });
    const rank = { breached: 0, at_risk: 1, ok: 2 } as const;
    out.sort((a, b) => rank[a.sla_state as keyof typeof rank] - rank[b.sla_state as keyof typeof rank] || (a.sla_remaining_ms ?? Infinity) - (b.sla_remaining_ms ?? Infinity));
    return out.slice(0, Math.min(Math.max(f.limit ?? 100, 1), 500));
  }

  setStatus(caseId: string, status: string, actor: string, note = "") {
    const r = this.row(caseId);
    const from = r.status as CaseStatus;
    if (!(CASE_STATUSES as readonly string[]).includes(status) || status === "merged") throw new CaseError("invalid", `status must be one of ${CASE_STATUSES.filter((s) => s !== "merged").join(", ")}`);
    if (!NEXT[from].includes(status as CaseStatus)) throw new CaseError("transition", `cannot go from ${from} to ${status}`);
    this.tx(() => {
      this.db.prepare("UPDATE cases SET status=?, resolved_at=? WHERE id=?").run(status, status === "resolved" || status === "closed" ? this.now() : null, caseId);
      this.log(caseId, "status", this.actor(actor), { from, to: status, note: note.slice(0, 500) || undefined });
    });
  }

  private linkEvidenceIn(caseId: string, eventId: string, note: string, actor: string) {
    const ev = this.db.prepare("SELECT body_sha256 FROM events WHERE id=?").get(eventId) as { body_sha256: string } | undefined;
    if (!ev) throw new CaseError("not_found", `no event ${eventId}`);
    const r = this.db.prepare("INSERT OR IGNORE INTO case_links(case_id,kind,ref,sha256,note,at) VALUES(?,?,?,?,?,?)").run(caseId, "evidence", eventId, ev.body_sha256, note.slice(0, 500), this.now());
    if (r.changes) this.log(caseId, "evidence", actor, { event: eventId, sha256: ev.body_sha256 });
  }

  /** Pin a stored event as evidence. The link records the raw body's sha256, so it is verifiable against the immutable store. */
  /**
   * Alert correlation: the newest still-open case (open, triage, in progress) carrying this correlation key and created
   * within the window, or undefined. Keys are opaque strings chosen by the workflow (a user, a host, an indicator).
   */
  /** A run that opened or joined a case failed: say so ON the case. Someone watching only cases must not take an approved
   *  containment that never happened for one that did. `error` arrives already masked. */
  runFailed(runId: string, error: string) {
    const linked = this.db.prepare("SELECT id FROM cases WHERE run_id=? UNION SELECT case_id FROM case_links WHERE kind='run' AND ref=? LIMIT 20").all(runId, runId) as { id: string }[];
    for (const c of linked) this.log(c.id, "run_failed", "engine", { run: runId, error: error.slice(0, 500), note: "This run did not finish. Do not assume anything it was going to do has happened." });
  }

  /**
   * "Run again from the start" repeats a failed run's case steps. The open case an earlier try of THIS run opened, with the
   * same title on the same event, is that case: the new run joins it instead of opening a twin. Only requeues count (not a
   * replay or a second delivery), a case a person resolved is not reopened, and each case is joined once per run.
   */
  rejoinRerun(runId: string, a: { event_id: string; title: string; severity: string }): { case_id: string; severity: string; raised: boolean } | undefined {
    const before = this.db.prepare("SELECT run_id FROM dead_letters WHERE requeued_run=?");
    const mine = this.db.prepare(`SELECT id FROM cases c WHERE run_id=? AND event_id=? AND title=? AND status IN ('open','triage','in_progress')
      AND NOT EXISTS (SELECT 1 FROM case_links l WHERE l.case_id=c.id AND l.kind='run' AND l.ref=?) ORDER BY created_at, rowid LIMIT 1`);
    let at = runId;
    for (let i = 0; i < 20; i++) {
      const prev = (before.get(at) as { run_id: string } | undefined)?.run_id;
      if (!prev) return undefined;
      const found = mine.get(prev, a.event_id, a.title.slice(0, 200), runId) as { id: string } | undefined;
      if (found) return this.tx(() => {
        this.db.prepare("INSERT OR IGNORE INTO case_links(case_id,kind,ref,at) VALUES(?,?,?,?)").run(found.id, "run", runId, this.now());
        const r = this.raise(found.id, a.severity);
        this.log(found.id, "rerun_joined", "engine", { run: runId, opened_by: prev, raised_to: r.raised ? a.severity : undefined });
        return { case_id: found.id, ...r };
      });
      at = prev;
    }
    return undefined;
  }

  /** Raise a case's severity, never lower it. The SLA re-arms to the new severity if that is sooner. */
  private raise(caseId: string, severity: string | undefined): { severity: string; raised: boolean } {
    const c = this.row(caseId);
    const rank = (x: string) => (SEVERITIES as readonly string[]).indexOf(x);
    const raised = !!severity && rank(severity) > rank(c.severity);
    if (raised) this.db.prepare("UPDATE cases SET severity=?, sla_due_at=MIN(COALESCE(sla_due_at, ?), ?) WHERE id=?").run(severity!, this.now() + SLA_MS[severity!]!, this.now() + SLA_MS[severity!]!, caseId);
    return { severity: raised ? severity! : c.severity, raised };
  }

  findCorrelated(key: string, windowMs: number): string | undefined {
    const r = this.db.prepare("SELECT id FROM cases WHERE corr_key=? AND status IN ('open','triage','in_progress') AND created_at>? ORDER BY created_at DESC LIMIT 1").get(key, this.now() - windowMs) as { id: string } | undefined;
    return r?.id;
  }
  setCorrelationKey(caseId: string, key: string) { this.db.prepare("UPDATE cases SET corr_key=? WHERE id=?").run(key, caseId); }

  /** Attach a repeat alert to an open case: its event as evidence, its run as a link, severity raised (never lowered). */
  attach(caseId: string, a: { event_id?: string; run_id?: string; severity?: string; key: string }): { severity: string; raised: boolean } {
    return this.tx(() => {
      this.row(caseId);
      if (a.event_id) this.linkEvidenceIn(caseId, a.event_id, "correlated alert", "engine");
      if (a.run_id) this.db.prepare("INSERT OR IGNORE INTO case_links(case_id,kind,ref,at) VALUES(?,?,?,?)").run(caseId, "run", a.run_id, this.now());
      const r = this.raise(caseId, a.severity);
      this.log(caseId, "correlated", "engine", { run: a.run_id, event: a.event_id, key: a.key.slice(0, 64), raised_to: r.raised ? a.severity : undefined });
      return r;
    });
  }

  addEvidence(caseId: string, eventId: string, actor: string, note = "") {
    if (this.row(caseId).status === "merged") throw new CaseError("merged", `case ${caseId} was merged`);
    this.tx(() => this.linkEvidenceIn(caseId, eventId, note, this.actor(actor)));
  }

  link(caseId: string, other: string, actor: string) {
    if (caseId === other) throw new CaseError("invalid", "a case cannot link to itself");
    this.row(caseId); this.row(other);
    this.tx(() => {
      for (const [a, b] of [[caseId, other], [other, caseId]] as const) this.db.prepare("INSERT OR IGNORE INTO case_links(case_id,kind,ref,at) VALUES(?,?,?,?)").run(a, "case", b, this.now());
      this.log(caseId, "linked", this.actor(actor), { case: other });
    });
  }

  /** Merge `from` into `into`: evidence and run links move over, `from` becomes read-only with status "merged". */
  merge(from: string, into: string, actor: string) {
    if (from === into) throw new CaseError("invalid", "cannot merge a case into itself");
    const f = this.row(from), t = this.row(into);
    if (f.status === "merged") throw new CaseError("merged", `case ${from} is already merged`);
    if (t.status === "merged") throw new CaseError("merged", `case ${into} is merged; merge into ${t.merged_into}`);
    const who = this.actor(actor);
    this.tx(() => {
      for (const l of this.db.prepare("SELECT kind, ref, sha256, note FROM case_links WHERE case_id=? AND kind IN ('evidence','run')").all(from) as { kind: string; ref: string; sha256: string | null; note: string | null }[])
        this.db.prepare("INSERT OR IGNORE INTO case_links(case_id,kind,ref,sha256,note,at) VALUES(?,?,?,?,?,?)").run(into, l.kind, l.ref, l.sha256, l.note, this.now());
      const rank = (s: unknown) => SEVERITIES.indexOf(s as (typeof SEVERITIES)[number]);
      const sev = rank(f.severity) > rank(t.severity) ? String(f.severity) : String(t.severity);
      this.db.prepare("UPDATE cases SET severity=? WHERE id=?").run(sev, into);
      this.db.prepare("UPDATE cases SET status='merged', merged_into=? WHERE id=?").run(into, from);
      this.log(from, "merged", who, { into });
      this.log(into, "absorbed", who, { from, severity: sev });
    });
  }

  /** Mark SLA breaches (unresolved cases past sla_due_at), once each. Called from the app heartbeat. */
  checkSla(): string[] {
    const due = this.db.prepare("SELECT id, sla_due_at FROM cases WHERE status IN ('open','triage','in_progress') AND sla_due_at <= ? AND sla_breached_at IS NULL").all(this.now()) as { id: string; sla_due_at: number }[];
    for (const c of due) this.tx(() => { this.db.prepare("UPDATE cases SET sla_breached_at=? WHERE id=?").run(this.now(), c.id); this.log(c.id, "sla_breached", "engine", { due_at: c.sla_due_at }); });
    return due.map((c) => c.id);
  }

  get(caseId: string) {
    const r = this.row(caseId);
    return {
      ...r, tags: JSON.parse(r.tags_json) as string[],
      links: this.db.prepare("SELECT kind, ref, sha256, note, at FROM case_links WHERE case_id=? ORDER BY at, kind, ref").all(caseId).map((x) => ({ ...(x as object) })) as { kind: string; ref: string; sha256: string | null; note: string | null }[],
      timeline: (this.db.prepare("SELECT seq, ts, kind, actor, data_json FROM case_timeline WHERE case_id=? ORDER BY seq").all(caseId) as { seq: number; ts: number; kind: string; actor: string; data_json: string }[])
        .map((t) => ({ seq: t.seq, ts: t.ts, kind: t.kind, actor: t.actor, data: JSON.parse(t.data_json) as Record<string, unknown> })),
    };
  }
}
