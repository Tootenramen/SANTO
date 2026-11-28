// Canary hooks wired (security's spec: server/security/canary_hook.test.ts): a hit opens a critical case once per audited row
// (a flood is throttled like other noisy rows), the hook never starts runs, and the hook list does not reveal which is a decoy to a role without users.manage.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress, startAdmin } from "../../tests/helpers.ts";

const PW = "correct horse battery staple 1";

test("canary hook: a hit opens a critical case; floods are throttled; the decoy is invisible in the hook list below users.manage; no runs", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  const admin = await startAdmin(app, "boot");
  try {
    const decoy = app.createHook({ name: "legacy-siem", auth: "santo", canary: true });
    const real = app.createHook({ name: "real", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: "*" }, steps: [{ id: "l", type: "log", message: "x" }] }).ok, true);
    for (let i = 0; i < 40; i++) await fetch(ing.url + decoy.url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const cases = app.db.prepare("SELECT title, severity FROM cases").all() as { title: string; severity: string }[];
    assert.ok(cases.length >= 1 && cases.length < 40, `one case per audited hit, throttled (got ${cases.length})`);
    assert.equal(cases[0]!.severity, "critical");
    assert.match(cases[0]!.title, /Decoy webhook URL was called \(POST from /);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM runs").get() as { n: number }).n, 0);
    // Which hooks are decoys is told to users.manage only (like decoy secrets): everyone else gets the same fields for both.
    app.auth.createUser(null, { name: "root", role: "admin", password: PW });
    const root = app.auth.authenticate(app.auth.login("root", PW).token)!;
    for (const role of ["viewer", "analyst", "approver"] as const) {
      app.auth.createUser(root, { name: role, role, password: PW });
      const res = await fetch(`${admin.url}/api/hooks`, { headers: { authorization: `Bearer ${app.auth.login(role, PW).token}` } });
      assert.equal(res.status, 200, role);
      const hooks = await res.text();
      assert.doesNotMatch(hooks, /canary/, `a ${role} cannot tell the decoy from a real hook`);
      assert.ok(hooks.includes(real.id) && hooks.includes(decoy.id));
    }
  } finally { await ing.close(); await admin.close(); }
});
