// Schedule triggers: a workflow with `trigger.schedule` (cron-lite, UTC) gets a synthetic event per fire, stored like any
// other event (raw, immutable, audited) under the pseudo hook "schedule". Downtime never causes a burst: a missed window
// fires ONCE on the next tick (with `missed` counted), then the schedule continues from now. Each fire carries an
// idempotency key (workflow + fire time), so two ticks can never fire the same window twice.
import type { DatabaseSync } from "node:sqlite";
import type { Audit } from "../store/db.ts";
import type { Ingress, Hook } from "../hooks/ingress.ts";
import type { Engine, Workflow } from "./engine.ts";
import { parseCron, nextCron } from "./control.ts";

const PSEUDO: Hook = { id: "schedule", name: "schedule", auth: "none", secret_sealed: null, enabled: 1, rate_per_min: 1, max_body: 4096, idempotency_path: null, shape_json: "{}" };

export class Scheduler {
  db: DatabaseSync; audit: Audit; ingress: Ingress; engine: Engine; now: () => number;
  constructor(o: { db: DatabaseSync; audit: Audit; ingress: Ingress; engine: Engine; now?: () => number }) {
    this.db = o.db; this.audit = o.audit; this.ingress = o.ingress; this.engine = o.engine; this.now = o.now ?? Date.now;
  }

  /** Every armed schedule with its next and last fire time (read-only; the state lives in the schedules table, so it survives restarts). */
  list() {
    return (this.db.prepare("SELECT s.workflow_id, s.expr, s.next_at, s.last_fired_at, w.name FROM schedules s LEFT JOIN workflows w ON w.id=s.workflow_id ORDER BY s.next_at IS NULL, s.next_at, s.workflow_id").all() as { workflow_id: string; expr: string; next_at: number | null; last_fired_at: number | null; name: string | null }[]).map((r) => ({ ...r }));
  }

  /** Fire every due schedule. Returns the run ids started. */
  tick(): string[] {
    const now = this.now();
    const runs: string[] = [];
    const wfs = this.db.prepare("SELECT id,json,version FROM workflows WHERE enabled=1").all() as { id: string; json: string; version: number }[];
    const live = new Set<string>();
    for (const r of wfs) {
      const wf = JSON.parse(r.json) as Workflow;
      const expr = wf.trigger.schedule;
      if (!expr) continue;
      live.add(wf.id);
      const cron = parseCron(expr);
      const st = this.db.prepare("SELECT expr, next_at FROM schedules WHERE workflow_id=?").get(wf.id) as { expr: string; next_at: number | null } | undefined;
      if (!st || st.expr !== expr) { // new or edited schedule: arm it from now, never fire retroactively
        this.db.prepare("INSERT INTO schedules(workflow_id,expr,next_at) VALUES(?,?,?) ON CONFLICT(workflow_id) DO UPDATE SET expr=excluded.expr, next_at=excluded.next_at").run(wf.id, expr, nextCron(cron, now) ?? null);
        continue;
      }
      if (st.next_at === null || st.next_at > now) continue;
      let missed = 0;
      for (let t = nextCron(cron, st.next_at); t !== undefined && t <= now && missed < 10_000; t = nextCron(cron, t)) missed++;
      const body = Buffer.from(JSON.stringify({ schedule: expr, fire_at: st.next_at, fired_at: now, missed }));
      const s = this.ingress.store(PSEUDO, { method: "SCHEDULE", contentType: "application/json", query: {}, headers: { "idempotency-key": `${wf.id}@${st.next_at}` }, body, authReason: "schedule", source: "schedule" });
      this.db.prepare("UPDATE schedules SET next_at=?, last_fired_at=? WHERE workflow_id=?").run(nextCron(cron, now) ?? null, now, wf.id);
      if (s.duplicate) continue;
      this.audit.append("scheduler", "schedule.fired", { workflow: wf.id, fire_at: st.next_at, missed, event: s.event_id });
      runs.push(this.engine.startRun(r, s.scope!));
    }
    for (const r of this.db.prepare("SELECT workflow_id FROM schedules").all() as { workflow_id: string }[]) if (!live.has(r.workflow_id)) this.db.prepare("DELETE FROM schedules WHERE workflow_id=?").run(r.workflow_id);
    return runs;
  }
}
