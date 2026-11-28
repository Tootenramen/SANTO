// The most restrictive matching rule decides (deny, then confirm, then allow), whatever order the file lists them in, and
// every matching confirm rule's approver limit holds. Plus the hard URL rule reading the same host a URL parser reads.
import test from "node:test";
import assert from "node:assert/strict";
import { decide, type Policy, type Rule } from "./decide.ts";
import { lint } from "./lint.ts";
import { ANA, MARIA, NOW, grant, req } from "./fixtures.ts";

const policy = (rules: Rule[], roles?: Record<string, string[]>): Policy => ({ version: 1, id: "p", maxGrantTtlMs: 3_600_000, rules, ...(roles ? { roles } : {}) });
const ctx = (g = grant({ resource: "hosts/prod/db1" })) => ({ now: () => NOW, grants: (id: string) => (id === g.id ? g : undefined), uses: () => 0 });
const ask = req({ resource: "hosts/prod/db1" });

const wideAllow: Rule = { id: "a", effect: "allow", actions: ["host.isolate"], resources: ["hosts/*"] };
const prodConfirm: Rule = { id: "c", effect: "confirm", actions: ["host.*"], resources: ["hosts/prod/*"] };

test("a matching confirm beats a matching allow in either order", () => {
  for (const rules of [[wideAllow, prodConfirm], [prodConfirm, wideAllow]]) {
    const d = decide(ask, policy(rules), ctx());
    assert.deepEqual([d.decision, d.rule], ["confirm", "c"]);
    assert.equal(decide({ ...ask, grantId: "g1" }, policy(rules), ctx()).decision, "allow");
  }
  assert.equal(decide(req({ resource: "hosts/web-1" }), policy([wideAllow, prodConfirm]), ctx()).decision, "allow", "outside the confirm rule the allow still works");
});

test("every matching confirm rule's approver limit holds, in either order", () => {
  const general: Rule = { id: "c1", effect: "confirm", actions: ["host.isolate"], resources: ["hosts/*"] };
  const limited: Rule = { ...prodConfirm, id: "c2", approvers: ["ir_lead"] };
  for (const rules of [[general, limited], [limited, general]]) {
    const other = ctx(grant({ resource: "hosts/prod/db1", approver: { id: "bob", kind: "human" } }));
    const no = decide({ ...ask, grantId: "g1" }, policy(rules, { maria: ["ir_lead"] }), other);
    assert.deepEqual([no.decision, no.rule], ["deny", "role.approver"]);
    assert.equal(decide({ ...ask, grantId: "g1" }, policy(rules, { [MARIA.id]: ["ir_lead"] }), ctx()).decision, "allow");
  }
});

test("two role-limited confirm rules both bind the approver", () => {
  const rules: Rule[] = [{ ...prodConfirm, id: "x", approvers: ["ir_lead"] }, { ...prodConfirm, id: "y", approvers: ["dba"] }];
  const one = decide({ ...ask, grantId: "g1" }, policy(rules, { maria: ["ir_lead"] }), ctx());
  assert.deepEqual([one.decision, one.rule], ["deny", "role.approver"]);
  assert.equal(decide({ ...ask, grantId: "g1" }, policy(rules, { maria: ["ir_lead", "dba"] }), ctx()).decision, "allow");
});

test("lint calls shadowed only a rule that really cannot matter", () => {
  const ids = (rules: Rule[], roles?: Record<string, string[]>) => lint(policy(rules, roles)).map((f) => `${f.id}:${f.rule ?? ""}`);
  const narrowAllow: Rule = { id: "n", effect: "allow", actions: ["host.isolate"], resources: ["hosts/prod/*"] };
  // an allow under a confirm never decides, wherever the confirm is listed
  assert.deepEqual(ids([narrowAllow, prodConfirm]), ["rule.shadowed:n"]);
  assert.deepEqual(ids([prodConfirm, narrowAllow]), ["rule.shadowed:n"]);
  // a confirm under an earlier allow now decides
  assert.deepEqual(ids([wideAllow, { ...prodConfirm, actions: ["host.isolate"] }]), []);
  // a later, narrower confirm that limits approvers still binds; one that adds nothing does not
  const general: Rule = { id: "g", effect: "confirm", actions: ["host.*"], resources: ["hosts/*"] };
  assert.deepEqual(ids([general, { ...prodConfirm, approvers: ["lead"] }], { maria: ["lead"] }), []);
  assert.deepEqual(ids([general, prodConfirm]), ["rule.shadowed:c"]);
});

test("the hard URL rule judges the host after the LAST @, as a URL parser does", () => {
  const open = policy([{ id: "all", effect: "allow", actions: ["*"], resources: ["*"] }]);
  for (const resource of ["http://a@b@127.0.0.1/x", "http://a@b@localhost/x", "http://a@b@169.254.169.254/x", "http://a@@10.0.0.1:80/x", "http://u@b@db.internal/x"]) {
    const d = decide(req({ proposer: ANA, resource }), open, ctx());
    assert.deepEqual([d.decision, d.rule], ["deny", "hard.ssrf"], resource);
  }
  assert.equal(decide(req({ resource: "http://a@b@example.com/x" }), open, ctx()).decision, "allow");
});

test("another spelling of a path does not step around a deny or a confirm", () => {
  const p = policy([
    { id: "wide", effect: "allow", actions: ["db.drop"], resources: ["*"] },
    { id: "no_prod", effect: "deny", actions: ["*"], resources: ["db/prod/*", "https://api.example.com/prod/*"] }]);
  const ask1 = (resource: string) => decide(req({ action: "db.drop", resource }), p, ctx());
  for (const resource of ["db/./prod/users", "db//prod/users", "./db/prod/users", "/db/prod/users", "db/prod/.", "db//", "https://api.example.com/./prod/x", "https://api.example.com//prod/x"]) {
    const d = ask1(resource);
    assert.deepEqual([d.decision, d.rule], ["deny", "hard.traversal"], resource);
  }
  for (const resource of ["db/test/users", "db/test/", "db/.hidden/x", "https://api.example.com/", "https://api.example.com", "https://api.example.com/a/b/", "cases/1.2"])
    assert.equal(ask1(resource).decision, "allow", resource);
});
