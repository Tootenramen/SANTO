// The audited gate: decide + write the decision to the chain BEFORE returning. If the audit sink fails, the answer is deny.
import { readFileSync } from "node:fs";
import { decide, type Ctx, type Decision, type Grant } from "./decide.ts";

export type Sink = { append(actor: string, action: string, data: unknown, ts?: number): unknown };

export class Gate {
  private grants = new Map<string, Grant>();
  private used = new Map<string, number>();
  private policy: unknown;
  private audit: Sink | null;
  private now: () => number;
  constructor(policy: unknown, audit: Sink | null, now: () => number = Date.now) { this.policy = policy; this.audit = audit; this.now = now; }

  private ctx(): Ctx { return { now: this.now, grants: (id) => this.grants.get(id), uses: (id) => this.used.get(id) ?? 0 }; }

  /** Rebuild grants, revocations and use counts from a (verified) audit file, so a restart forgets nothing. */
  restore(auditPath: string): void {
    for (const line of readFileSync(auditPath, "utf8").split("\n")) {
      if (!line) continue;
      const e = JSON.parse(line) as { action: string; data: any };
      if (e.action === "celia.grant.issue") this.grants.set(e.data.id, { ...e.data });
      else if (e.action === "celia.grant.revoke") { const g = this.grants.get(e.data.grantId); if (g) g.revoked = true; }
      else if (e.action === "celia.decision" && e.data?.decision?.decision === "allow" && typeof e.data?.request?.grantId === "string") this.used.set(e.data.request.grantId, (this.used.get(e.data.request.grantId) ?? 0) + 1);
    }
  }

  /** Issue a grant. decide() enforces human approver and proposer/approver/executor distinctness at use time. */
  issue(g: Grant): void {
    if (!this.audit) throw new Error("no audit sink");
    this.audit.append(g.approver.id, "celia.grant.issue", g, this.now());
    this.grants.set(g.id, { ...g });
  }
  revoke(grantId: string, by: string): boolean {
    const g = this.grants.get(grantId);
    if (!g || !this.audit) return false;
    this.audit.append(by, "celia.grant.revoke", { grantId }, this.now());
    g.revoked = true;
    return true;
  }

  decide(request: unknown): Decision {
    let d = decide(request, this.policy, this.ctx());
    const q = request as { proposer?: { id?: unknown }; grantId?: unknown } | null;
    try {
      if (!this.audit) throw new Error("audit sink unavailable");
      const actor = typeof q?.proposer?.id === "string" ? q.proposer.id : "unknown";
      this.audit.append(actor, "celia.decision", { request: q, decision: d }, this.now());
      if (d.decision === "allow" && typeof q?.grantId === "string") this.used.set(q.grantId, (this.used.get(q.grantId) ?? 0) + 1);
    } catch (e) {
      d = { decision: "deny", rule: "fail.closed", reason: `audit failed: ${(e as Error).message}` };
    }
    return d;
  }
}
