// Workflow-level egress.allow for raw http steps (security lane spec, SEC-2), and URL-encoding of pack url values.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp } from "../../tests/helpers.ts";

const ingest = (app: ReturnType<typeof makeApp>, hookId: string, body: unknown = {}) =>
  app.ingress.ingest(app.ingress.hook(hookId)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
const runOf = (app: ReturnType<typeof makeApp>, rid: string) => ({ ...(app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null }) });

test("egress.allow: validated at save, enforced at run (incl. redirect hops), refusals audited", async () => {
  const seen: string[] = [];
  const target = await listen((req, res) => {
    seen.push(req.url ?? "");
    if (req.url === "/bounce") { res.writeHead(302, { location: "http://localhost:1/elsewhere" }); res.end(); return; }
    res.end("{}");
  });
  try {
    const app = makeApp();
    const hook = app.createHook({ name: "h", auth: "none" });
    const allow = [`127.0.0.1:${target.port}`];
    assert.match(app.saveWorkflow({ id: "bad", name: "b", trigger: { hook: "*" }, egress: { allow: ["*.com"] }, steps: [{ id: "s", type: "log", message: "x" }] }).errors.join(), /wildcard needs a registrable domain/);
    assert.match(app.saveWorkflow({ id: "bad2", name: "b", trigger: { hook: "*" }, egress: { allow }, steps: [{ id: "s", type: "http", url: "https://evil.example/x" }] }).errors.join(), /steps\[0\].url host is not in egress.allow/);

    const wf = (id: string, url: string) => assert.deepEqual(app.saveWorkflow({ id, name: id, trigger: { hook: hook.id, when: `event.body.wf == '${id}'` }, egress: { allow }, steps: [{ id: "s", type: "http", url }] }).errors, []);
    wf("ok", `${target.url}/fine`);
    wf("tpl", "{{ event.body.url }}");
    wf("bounce", `${target.url}/bounce`);
    const ok = ingest(app, hook.id, { wf: "ok" });
    const tpl = ingest(app, hook.id, { wf: "tpl", url: "http://localhost:9/x" });
    const bounce = ingest(app, hook.id, { wf: "bounce" });
    await app.engine.idle();
    assert.equal(runOf(app, ok).status, "succeeded");
    assert.match(runOf(app, tpl).error!, /^s: egress_blocked \(not_allowlisted\)/, "a templated url is checked at run time");
    assert.match(runOf(app, bounce).error!, /egress_blocked \(not_allowlisted\)/, "the redirect hop is held to the allowlist");
    assert.deepEqual(seen, ["/fine", "/bounce"]);
    const rows = app.db.prepare("SELECT data_json FROM audit WHERE action='egress.blocked'").all() as { data_json: string }[];
    assert.deepEqual(rows.map((r) => JSON.parse(r.data_json).code), ["not_allowlisted", "not_allowlisted"]);
    assert.equal(JSON.parse(rows[0]!.data_json).pack, undefined);
  } finally { await target.close(); }
});

test("SANTO_EGRESS=allowlist: an http step in a workflow without egress.allow is refused", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "s", type: "http", url: "https://example.org/x" }] });
  process.env.SANTO_EGRESS = "allowlist";
  try {
    const rid = ingest(app, hook.id);
    await app.engine.idle();
    assert.match(runOf(app, rid).error!, /egress_blocked \(no_allowlist\)/);
  } finally { delete process.env.SANTO_EGRESS; }
});

test("pack url values are percent-encoded (config.* is not), so input cannot rewrite path or query", async () => {
  const seen: string[] = [];
  const target = await listen((req, res) => { seen.push(req.url ?? ""); res.end("{}"); });
  try {
    const dir = join(tmp(), "packs"); mkdirSync(dir);
    writeFileSync(join(dir, "intel.json"), JSON.stringify({ id: "intel", name: "Intel", version: "1", egress_hosts: ["intel.example.com"], config: { base_url: "https://intel.example.com" },
      actions: { lookup: { input_schema: { type: "object", required: ["q"], properties: { q: { type: "string" } } }, http: { url: "{{ config.base_url }}/v1/items/{{ input.q }}?src={{ input.q }}" } } } }));
    const app = makeApp({ packsDir: dir });
    app.configurePack("intel", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] });
    const hook = app.createHook({ name: "h", auth: "none" });
    app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "l", type: "action", action: "intel.lookup", input: { q: "{{ event.body.q }}" } }] });
    const rid = ingest(app, hook.id, { q: "abc/../admin?x=1&y=2#frag" });
    await app.engine.idle();
    assert.equal(runOf(app, rid).status, "succeeded");
    assert.deepEqual(seen, ["/v1/items/abc%2F..%2Fadmin%3Fx%3D1%26y%3D2%23frag?src=abc%2F..%2Fadmin%3Fx%3D1%26y%3D2%23frag"]);
  } finally { await target.close(); }
});
