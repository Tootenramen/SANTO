// Vault wiring: the engine asks for secrets AS a consumer (workflow or pack), so scopes hold and every use is audited.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { createApp } from "../app.ts";
import { makeApp, tmp } from "../../tests/helpers.ts";
import { openDb } from "../store/db.ts";
import { seal, loadMasterKey } from "../security/secrets.ts";
import type { FetchResult } from "../security/ssrf.ts";

test("scoped secret: the allowed workflow gets it (audited secret.used), another workflow is refused (secret.denied)", async () => {
  const auths: string[] = [];
  const fetcher = async (_u: string, o: { headers?: Record<string, string> } = {}): Promise<FetchResult> => { auths.push(o.headers?.authorization ?? ""); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; };
  const app = makeApp({ fetcher: fetcher as never });
  app.secrets.set("TOKEN", "s3cr3t-value", { workflows: ["allowed"] });
  const hook = app.createHook({ name: "h", auth: "none" });
  const step = { id: "s", type: "http", url: "https://example.org/x", headers: { authorization: "Bearer {{ secrets.TOKEN }}" } };
  for (const id of ["allowed", "other"]) app.saveWorkflow({ id, name: id, trigger: { hook: hook.id }, steps: [step] });
  const runs = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs;
  await app.engine.idle();
  const st = Object.fromEntries(runs.map((r) => { const x = app.db.prepare("SELECT workflow_id, status, error FROM runs WHERE id=?").get(r) as { workflow_id: string; status: string; error: string }; return [x.workflow_id, x]; }));
  assert.equal(st.allowed!.status, "succeeded");
  assert.equal(st.other!.status, "failed");
  assert.match(st.other!.error, /secret TOKEN is not available to workflow other/);
  assert.deepEqual(auths, ["Bearer s3cr3t-value"]);
  const acts = (app.db.prepare("SELECT action, data_json FROM audit WHERE action LIKE 'secret.%'").all() as { action: string; data_json: string }[]).map((r) => r.action);
  assert.ok(acts.includes("secret.used") && acts.includes("secret.denied"), acts.join());
  assert.ok(!JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()).includes("s3cr3t-value"));
});

test("secrets are masked in every encoding (percent-encoded pack URLs, form encoding) and in error strings", async () => {
  const { writeFileSync } = await import("node:fs");
  const { listen } = await import("../../tests/helpers.ts");
  const seen: string[] = [];
  const target = await listen((req, res) => { seen.push(req.url ?? ""); res.writeHead(req.url?.includes("fail") ? 500 : 200); res.end("{}"); });
  try {
    const dir = join(tmp(), "packs"); mkdirSync(dir);
    writeFileSync(join(dir, "mm.json"), JSON.stringify({ id: "mm", name: "MM", version: "1", secrets: ["HOOK_KEY"], egress_hosts: ["mm.example.com"], config: { base_url: "https://mm.example.com" },
      actions: { post: { input_schema: { type: "object", properties: { p: { type: "string" } } }, http: { method: "POST", url: "{{ config.base_url }}/hooks/{{ secrets.HOOK_KEY }}/{{ input.p }}", body: { k: "{{ secrets.HOOK_KEY }}" } } } } }));
    const app = makeApp({ packsDir: dir });
    const secret = "ab+cd/ef==xyz secret";
    app.secrets.set("HOOK_KEY", secret);
    app.configurePack("mm", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] });
    const hook = app.createHook({ name: "h", auth: "none" });
    app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ok", type: "action", action: "mm.post", input: { p: "x" } },
      { id: "bad", type: "action", action: "mm.post", input: { p: "fail" } },
    ] });
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    await app.engine.idle();
    assert.equal(seen[0], `/hooks/${encodeURIComponent(secret)}/x`, "the target got the real (encoded) value");
    const stored = JSON.stringify(app.db.prepare("SELECT input_json, output_json, error FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT error FROM runs").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all());
    for (const form of [secret, encodeURIComponent(secret), encodeURIComponent(secret).replace(/%20/g, "+"), "ab+cd/ef=="]) assert.ok(!stored.includes(form), `leaked as ${form}`);
    assert.ok(stored.includes("/hooks/***/x"));
  } finally { await target.close(); }
});

test("v1 secrets are migrated into the vault once, and the v1 sealed copy is removed", () => {
  const d = tmp(); const dataDir = join(d, "data"); mkdirSync(dataDir); const packs = join(d, "packs"); mkdirSync(packs);
  const key = loadMasterKey(dataDir);
  const db = openDb(join(dataDir, "santo.db"));
  db.prepare("INSERT INTO secrets(name,sealed,updated_at) VALUES(?,?,?)").run("OLD_KEY", seal(key, "legacy-value"), 1);
  db.close();
  const app = createApp({ dataDir, packsDir: packs });
  assert.deepEqual(app.secrets.names(), ["OLD_KEY"]);
  assert.equal(app.secrets.get("OLD_KEY", { workflow: "w" }), "legacy-value");
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM secrets").get() as { n: number }).n, 0);
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='secrets.migrated'").get() as { n: number }).n, 1);
  assert.equal(app.secrets.get("NOPE", {}), undefined);
});
