import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { lint } from "./lint.ts";
import type { Policy } from "./decide.ts";

const base: Policy = { version: 1, id: "p", maxGrantTtlMs: 600000, roles: { maria: ["lead"] }, rules: [
  { id: "a", effect: "confirm", actions: ["host.isolate"], resources: ["hosts/*"], approvers: ["lead"] },
  { id: "b", effect: "allow", actions: ["case.read"], resources: ["cases/*"] } ] };
const ids = (p: unknown) => lint(p).map((f) => `${f.id}:${f.rule ?? ""}`);

test("lint: a tight policy is clean", () => assert.deepEqual(lint(base), []));

test("lint: shadowed, wide, unheld role, long ttl, invalid", () => {
  assert.deepEqual(ids({ ...base, rules: [...base.rules, { id: "c", effect: "allow", actions: ["case.read"], resources: ["cases/1"] }] }), ["rule.shadowed:c"]);
  assert.deepEqual(ids({ ...base, rules: [{ id: "d", effect: "deny", actions: ["*"], resources: ["db/*"] }, { id: "e", effect: "allow", actions: ["x.y"], resources: ["db/a"] }] }), ["rule.shadowed:e"]);
  assert.ok(ids({ ...base, rules: [{ id: "w", effect: "allow", actions: ["*"], resources: ["a/*"] }] }).includes("rule.allow_wide:w"));
  assert.ok(ids({ ...base, rules: [{ id: "u", effect: "confirm", actions: ["a.b"], resources: ["x/*"], approvers: ["ghost"] }] }).includes("role.unheld:u"));
  assert.ok(ids({ ...base, maxGrantTtlMs: 90_000_000 }).includes("ttl.long:"));
  assert.deepEqual(ids({ version: 3 }), ["policy.invalid:"]);
  // a later narrower rule is not shadowed by an earlier rule with a different action
  assert.deepEqual(lint({ ...base, rules: [...base.rules, { id: "z", effect: "allow", actions: ["case.write"], resources: ["cases/1"] }] }), []);
});

test("lint CLI: exit codes", () => {
  const d = mkdtempSync(join(tmpdir(), "lint-"));
  const run = (obj: unknown) => { const f = join(d, "p.json"); writeFileSync(f, typeof obj === "string" ? obj : JSON.stringify(obj)); return spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "server/security/celia/lint.ts", f], { encoding: "utf8" }).status; };
  assert.equal(run(base), 0);
  assert.equal(run({ ...base, maxGrantTtlMs: 90_000_000 }), 1);
  assert.equal(run("{bad"), 2);
  assert.equal(run({ version: 9 }), 2);
});
