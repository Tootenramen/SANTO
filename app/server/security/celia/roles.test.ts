// SANTO-F22: who may approve what. Roles are policy data; a confirm rule can name the roles allowed to approve it.
import test from "node:test";
import assert from "node:assert/strict";
import { policyProblem, type Policy } from "./decide.ts";
import { POLICY, grant, req, mk } from "./fixtures.ts";

const P: Policy = {
  ...POLICY,
  roles: { maria: ["ir_lead"], sam: ["analyst"], constructor: ["ir_lead"] },
  rules: [
    { id: "r.isolate", effect: "confirm", actions: ["host.isolate"], resources: ["hosts/*"], approvers: ["ir_lead"] },
    { id: "r.disable", effect: "confirm", actions: ["user.disable"], resources: ["users/*"] }, // any human
  ],
};
const m = (id: string, kind: "human" | "agent" = "human") => ({ id, kind });
const go = (approver: ReturnType<typeof m>, r = req(), g = {}) => mk([grant({ approver, ...g })], undefined, P).gate.decide({ ...r, grantId: "g1" });

test("a holder of the named role may approve; another human may not; an unknown human may not", () => {
  assert.deepEqual([go(m("maria")).decision, go(m("maria")).rule], ["allow", "r.isolate"]);
  assert.equal(go(m("sam")).rule, "role.approver");
  assert.equal(go(m("nobody")).rule, "role.approver");
});

test("a rule without approvers accepts any human (unchanged); an agent holding the role is still refused", () => {
  const r = req({ action: "user.disable", resource: "users/42" });
  assert.equal(go(m("sam"), r, { action: "user.disable", resource: "users/42" }).decision, "allow");
  assert.equal(go(m("maria", "agent")).rule, "grant.approver");
});

test("role lookup cannot be fooled by prototype keys", () => {
  for (const id of ["__proto__", "toString", "hasOwnProperty", "valueOf"]) assert.equal(go(m(id)).rule, "role.approver", id);
  assert.equal(go(m("constructor")).decision, "allow"); // an own key literally named constructor is just a name
});

test("self-approval still wins over role: the proposer holding the role cannot approve its own request", () => {
  const d = go(m("maria"), req({ proposer: m("maria") }), { proposer: "maria" });
  assert.equal(d.rule, "sod.self_approval");
});

test("policy validation: approvers must be roles on a confirm rule; roles must be well-formed", () => {
  assert.equal(policyProblem(P), null);
  assert.match(policyProblem({ ...P, rules: [{ id: "x", effect: "allow", actions: ["a"], resources: ["b"], approvers: ["ir_lead"] }] })!, /confirm/);
  assert.match(policyProblem({ ...P, rules: [{ id: "x", effect: "confirm", actions: ["a"], resources: ["b"], approvers: [] }] })!, /approvers/);
  assert.match(policyProblem({ ...P, roles: [] as never })!, /roles/);
  assert.match(policyProblem({ ...P, roles: { a: "ir_lead" as never } })!, /roles for a/);
  assert.equal(mk([], undefined, { ...P, roles: [] }).gate.decide(req()).rule, "policy.invalid");
});
