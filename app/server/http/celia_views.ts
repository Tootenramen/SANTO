// Read-only views over the CELIA audit file (core, for the console). The file is the single source of truth: grants, revocations
// and use counts are derived from it exactly as Gate.restore does, so what the console shows is what the gate enforces.
import { existsSync, readFileSync } from "node:fs";

type Line = { ts: number; actor: string; action: string; data: any };
function lines(path: string): Line[] {
  if (!existsSync(path)) return [];
  const out: Line[] = [];
  for (const l of readFileSync(path, "utf8").split("\n")) { if (!l) continue; try { out.push(JSON.parse(l) as Line); } catch { /* verify reports damage; views skip it */ } }
  return out;
}

/** Most recent decisions first, with the rule that fired. `limit` is clamped to 1..500. */
export function recentDecisions(path: string, limit = 50) {
  const n = Math.min(500, Math.max(1, Math.floor(limit) || 50));
  return lines(path).filter((e) => e.action === "celia.decision").slice(-n).reverse().map((e) => ({
    ts: e.ts, proposer: e.actor, action: e.data?.request?.action ?? null, resource: e.data?.request?.resource ?? null, grant_id: e.data?.request?.grantId ?? null,
    decision: e.data?.decision?.decision ?? null, rule: e.data?.decision?.rule ?? null, reason: e.data?.decision?.reason ?? null,
  }));
}

/** Every grant ever issued with its live state: active (not revoked, not expired, uses left), revoked, expired or used_up. */
export function grantList(path: string, now = Date.now()) {
  const g = new Map<string, any>(), uses = new Map<string, number>(), revoked = new Map<string, { by: string; at: number }>();
  for (const e of lines(path)) {
    if (e.action === "celia.grant.issue" && typeof e.data?.id === "string") g.set(e.data.id, e.data);
    else if (e.action === "celia.grant.revoke") revoked.set(e.data?.grantId, { by: e.actor, at: e.ts });
    else if (e.action === "celia.decision" && e.data?.decision?.decision === "allow" && typeof e.data?.request?.grantId === "string") uses.set(e.data.request.grantId, (uses.get(e.data.request.grantId) ?? 0) + 1);
  }
  return [...g.values()].map((x) => {
    const used = uses.get(x.id) ?? 0, max = typeof x.maxUses === "number" ? x.maxUses : 1, rv = revoked.get(x.id);
    const status = rv ? "revoked" : now >= x.expiresAt ? "expired" : used >= max ? "used_up" : "active";
    return { id: x.id, proposer: x.proposer, executor: x.executor, action: x.action, resource: x.resource, approver: x.approver?.id ?? null, issued_at: x.issuedAt, expires_at: x.expiresAt, max_uses: max, uses: used, status, ...(rv ? { revoked_by: rv.by, revoked_at: rv.at } : {}) };
  }).sort((a, b) => b.issued_at - a.issued_at);
}
