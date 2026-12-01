// A dialog that promises what the server will do is held to the real server here.
//   node --disable-warning=ExperimentalWarning --test web/dialog_claims.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, startIngress } from "../tests/helpers.ts";
import { mk, req, grant, NOW, POLICY } from "../server/security/celia/fixtures.ts";

const read = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", f), "utf8").replace(/\r\n/g, "\n");
const ui = vm.runInNewContext(`${read("35_claims.js")};({ formOffWords, MERGE_WORDS, grantRevokeWords })`) as { formOffWords(auth: string, on: boolean): string; MERGE_WORDS: string; grantRevokeWords(g: unknown): string };

test("turning a form off opens the hook to any body again, and the dialog says so", async () => {
  assert.match(read("30_hooks.js"), /confirmDialog\("Turn the form off\?", formOffWords\(x\.auth, !!\(now \|\| x\)\.enabled\)/, "the dialog uses these words");
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "f", auth: "none" });
    const post = async () => (await fetch(ing.url + hook.url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"anything":"else"}' })).status;
    app.setHookForm(hook.id, { title: "Report", schema: { type: "object", properties: { email: { type: "string", maxLength: 100 } }, required: ["email"] } }, "t");
    assert.equal(await post(), 422, "with the form on, another body is refused");
    app.setHookForm(hook.id, null, "t");
    assert.equal(await post(), 202, "with it off, the same body is accepted");
    app.db.prepare("UPDATE hooks SET enabled=0 WHERE id=?").run(hook.id);
    assert.equal(await post(), 404, "a paused hook accepts nothing");
    assert.match(ui.formOffWords("none", true), /The hook stays on.*accepts any body again.*from anyone who has its address, because it has no authentication\. To stop it accepting anything, pause the hook\./);
    assert.match(ui.formOffWords("bearer", true), /from anyone who holds its key\./);
    assert.doesNotMatch(ui.formOffWords("bearer", true), /no authentication/);
    const paused = ui.formOffWords("none", false);
    assert.match(paused, /^The hook is paused, so it accepts nothing now\. When it is turned on again without the form, it accepts any body again/);
    assert.doesNotMatch(paused, /stays on|pause the hook|public page stops/);
  } finally { await ing.close(); }
});

test("a merge adds evidence to the other case and leaves the comments where they were, as the dialog says", () => {
  assert.match(read("80_more.js"), /confirmDialog\("Merge this case\?", MERGE_WORDS/);
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  const ev = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).event_id;
  const from = app.cases.create({ title: "dup", severity: "critical", actor: "user:a" }), into = app.cases.create({ title: "kept", severity: "low", actor: "user:a" });
  app.cases.comment(from, "what the analyst found", "user:a");
  app.cases.addEvidence(from, ev, "user:a");
  app.cases.merge(from, into, "user:a");
  const a = app.cases.get(from), b = app.cases.get(into);
  assert.ok(b.links.some((l) => l.kind === "evidence" && l.ref === ev), "evidence is added to the other case");
  assert.equal(b.severity, "critical", "the higher severity");
  assert.ok(a.timeline.some((t) => JSON.stringify(t).includes("what the analyst found")), "the comment stays here");
  assert.ok(!b.timeline.some((t) => JSON.stringify(t).includes("what the analyst found")), "and is not on the other case");
  assert.throws(() => app.cases.comment(from, "more", "user:a"), /merged/);
  assert.match(ui.MERGE_WORDS, /Its comments and timeline stay here, and this case becomes read-only/);
});

test("revoking a grant ends that grant only, and the dialog does not promise more", () => {
  assert.match(read("87_celia.js"), /confirmDialog\("Revoke this grant\?", grantRevokeWords\(g\)/);
  const { gate } = mk([grant({ id: "g1" }), grant({ id: "g2" })]);
  assert.equal(gate.revoke("g1", "maria"), true);
  assert.equal(gate.decide(req({ grantId: "g1" })).rule, "grant.revoked", "the revoked grant is refused");
  assert.equal(gate.decide(req({ id: "r2", grantId: "g2" })).decision, "allow", "the same holder, action and resource, under another live grant");
  const open = { ...POLICY, rules: [{ id: "r.open", effect: "allow", actions: ["host.isolate"], resources: ["hosts/*"] }] };
  const other = mk([grant({ id: "g1" })], NOW, open).gate;
  other.revoke("g1", "maria");
  assert.equal(other.decide(req({ grantId: "g1" })).decision, "allow", "a rule that allows without a grant does not look at it");
  const words = ui.grantRevokeWords({ proposer: "ana", action: "host.isolate", resource: "hosts/web-1" });
  assert.match(words, /It ends only this grant: another live grant, or a policy rule that allows the action without one, still applies/);
  assert.doesNotMatch(words, /no longer be able/);
});
