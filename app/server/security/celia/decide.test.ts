// SANTO-CELIA-1: default deny, fail closed, expiry, revocation, self-approval refused, replay refused.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Grant, Request } from "./decide.ts";
import { decide } from "./decide.ts";
import { Gate } from "./gate.ts";
import { POLICY, ANA, NOW, req, grant, mk } from "./fixtures.ts";

test("default deny: no rule, no allow", () => {
  const { gate } = mk();
  const d = gate.decide(req({ action: "case.delete", resource: "cases/1" }));
  assert.deepEqual([d.decision, d.rule], ["deny", "default.deny"]);
});

test("allow names its rule; deny beats allow", () => {
  const { gate } = mk();
  assert.deepEqual([gate.decide(req({ action: "case.read", resource: "cases/9" })).decision, gate.decide(req({ action: "case.read", resource: "cases/9" })).rule], ["allow", "r.read"]);
  const d = gate.decide(req({ action: "db.drop", resource: "db/prod/users" }));
  assert.deepEqual([d.decision, d.rule], ["deny", "r.no_prod_db"]);
});

test("confirm without a grant asks for a human; with a valid grant it allows once", () => {
  const { gate } = mk([grant()]);
  assert.equal(gate.decide(req()).decision, "confirm");
  const ok = gate.decide(req({ grantId: "g1" }));
  assert.deepEqual([ok.decision, ok.rule], ["allow", "r.isolate"]);
  const replay = gate.decide(req({ grantId: "g1" }));
  assert.deepEqual([replay.decision, replay.rule], ["deny", "grant.used"]);
});

test("fail closed: bad policy, missing policy, garbage request, throwing ctx", () => {
  for (const p of [null, undefined, "x", [], {}, { ...POLICY, version: 2 }, { ...POLICY, maxGrantTtlMs: 0 }, { ...POLICY, rules: [{ id: "x", effect: "maybe", actions: ["a"], resources: ["b"] }] },
    { ...POLICY, rules: [POLICY.rules[0], POLICY.rules[0]] }]) {
    const { gate } = mk([], NOW, p);
    const d = gate.decide(req({ action: "case.read", resource: "cases/1" }));
    assert.deepEqual([d.decision, d.rule], ["deny", "policy.invalid"], JSON.stringify(p));
  }
  for (const r of [null, undefined, 5, "x", {}, req({ action: "Case.Read" }), req({ resource: 7 as never }), req({ proposer: { id: "", kind: "agent" } })]) {
    assert.equal(mk().gate.decide(r).decision, "deny");
  }
  const boom = decide(req({ grantId: "g1" }), POLICY, { now: () => { throw new Error("clock"); }, grants: () => grant(), uses: () => 0 });
  assert.deepEqual([boom.decision, boom.rule], ["deny", "fail.closed"]);
});

test("fail closed: audit sink missing or failing means deny, even for an allow", () => {
  const nosink = new Gate(POLICY, null, () => NOW);
  assert.equal(nosink.decide(req({ action: "case.read", resource: "cases/1" })).rule, "fail.closed");
  const broken = new Gate(POLICY, { append() { throw new Error("disk full"); } }, () => NOW);
  const d = broken.decide(req({ action: "case.read", resource: "cases/1" }));
  assert.deepEqual([d.decision, d.rule], ["deny", "fail.closed"]);
});

test("expiry: a grant works before expiresAt and not at or after it", () => {
  const a = mk([grant()], NOW + 59_999);
  assert.equal(a.gate.decide(req({ grantId: "g1" })).decision, "allow");
  const b = mk([grant()], NOW + 60_000);
  assert.equal(b.gate.decide(req({ grantId: "g1" })).rule, "grant.expired");
  const c = mk([grant({ expiresAt: NOW + 7_200_000 })]);
  assert.equal(c.gate.decide(req({ grantId: "g1" })).rule, "grant.ttl");
});

test("revocation: a revoked grant is dead, and the revoke is in the audit", () => {
  const { gate, audit } = mk([grant()]);
  assert.equal(gate.revoke("g1", "maria"), true);
  assert.equal(gate.decide(req({ grantId: "g1" })).rule, "grant.revoked");
  assert.match(readFileSync(audit.path, "utf8"), /celia\.grant\.revoke/);
});

test("self-approval refused: approver may not be proposer or executor, and must be human", () => {
  for (const [approver, rule] of [[{ id: "ana", kind: "human" as const }, "sod.self_approval"], [{ id: "otto", kind: "human" as const }, "sod.self_approval"], [{ id: "bot", kind: "agent" as const }, "grant.approver"]] as const) {
    const { gate } = mk([grant({ approver })]);
    assert.equal(gate.decide(req({ grantId: "g1" })).rule, rule);
  }
  // proposer == executor is refused for agents even on an allow rule
  const { gate } = mk();
  assert.equal(gate.decide(req({ executor: ANA, action: "case.read", resource: "cases/1" })).rule, "sod.proposer_executor");
});

test("grants are scoped: other resource, other action, other parties, wildcard grants", () => {
  const cases: [Partial<Grant>, Partial<Request>][] = [
    [{ resource: "hosts/web-2" }, {}], [{ resource: "*" }, {}], [{ action: "*" }, {}], [{ proposer: "someone" }, {}], [{ executor: "someone" }, {}],
    [{}, { resource: "hosts/web-9" }],
  ];
  for (const [g, r] of cases) assert.equal(mk([grant(g)]).gate.decide(req({ grantId: "g1", ...r })).rule, "grant.scope", JSON.stringify([g, r]));
  assert.equal(mk().gate.decide(req({ grantId: "nope" })).rule, "grant.missing");
});
