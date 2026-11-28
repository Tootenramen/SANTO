// Shared CELIA test fixtures.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Policy, Request } from "./decide.ts";
import { FileAudit } from "./audit.ts";
import { Gate } from "./gate.ts";

export const POLICY: Policy = {
  version: 1, id: "test-policy", maxGrantTtlMs: 3_600_000,
  rules: [
    { id: "r.read", effect: "allow", actions: ["case.read"], resources: ["cases/*"] },
    { id: "r.isolate", effect: "confirm", actions: ["host.isolate"], resources: ["hosts/*"] },
    { id: "r.no_prod_db", effect: "deny", actions: ["*"], resources: ["db/prod/*"] },
    { id: "r.allow_all_db", effect: "allow", actions: ["db.drop"], resources: ["db/*"] }, // must lose to the deny above
  ],
};
export const ANA = { id: "ana", kind: "agent" as const };
export const OTTO = { id: "otto", kind: "agent" as const };
export const MARIA = { id: "maria", kind: "human" as const };
export const req = (o: Partial<Request> = {}): Request => ({ id: "req1", proposer: ANA, executor: OTTO, action: "host.isolate", resource: "hosts/web-1", ...o });
export const NOW = 1_800_000_000_000;
export const grant = (o: Partial<Grant> = {}): Grant => ({ id: "g1", proposer: "ana", executor: "otto", action: "host.isolate", resource: "hosts/web-1", approver: MARIA, issuedAt: NOW, expiresAt: NOW + 60_000, ...o });
export function mk(grants: Grant[] = [], now = NOW, policy?: unknown) {
  const pol = arguments.length >= 3 ? policy : POLICY; // an explicit undefined policy must stay undefined
  const dir = mkdtempSync(join(tmpdir(), "celia-"));
  const audit = new FileAudit(join(dir, "a.jsonl"));
  const clock = { t: now };
  const gate = new Gate(pol, audit, () => clock.t);
  for (const g of grants) gate.issue(g);
  return { gate, audit, clock, dir };
}

