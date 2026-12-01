// Template install API (PAR-3 consumer) + PAR-11 readiness: the real gallery loads; install binds a hook and saves the workflow
// DISABLED; enabling is refused until every pack secret and workflow secret is set; "try" dry-runs a fixture and stores nothing.
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

test("templates: catalogue, try on a fixture, install disabled, enable gated on readiness", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  const count = (t: string) => (app.db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n;
  try {
    const list = await call("GET", "/api/templates");
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.errors, [], "every gallery file loads");
    assert.ok(list.body.templates.length >= 31);
    const ioc = list.body.templates.find((t: { id: string }) => t.id === "ioc-enrichment");
    assert.deepEqual(ioc.readiness.problems, ['pack "abuseipdb" needs secret ABUSEIPDB_KEY', 'pack "virustotal" needs secret VT_API_KEY', "secret FIREWALL_URL is not set"]);

    // Try: a dry run against the template's own fixture. Nothing is stored or sent.
    const before = ["events", "runs", "workflows", "hooks"].map(count);
    const tried = await call("POST", "/api/templates/ioc-enrichment/try", { fixture: "known scanner IP" });
    assert.equal(tried.status, 200, JSON.stringify(tried.body));
    assert.equal(tried.body.fixture, "known scanner IP");
    assert.deepEqual(tried.body.steps.map((s: { id: string }) => s.id), ["vt", "abuse", "verdict", "unknown", "kase", "approve", "block"]);
    assert.deepEqual(["events", "runs", "workflows", "hooks"].map(count), before);
    assert.equal((await call("POST", "/api/templates/ioc-enrichment/try", { fixture: "nope" })).status, 422);

    // Install: new signed hook, workflow saved disabled, checklist returned.
    const inst = await call("POST", "/api/templates/ioc-enrichment/install", {});
    assert.equal(inst.status, 201, JSON.stringify(inst.body));
    assert.equal(inst.body.enabled, false);
    assert.match(inst.body.hook.id, /^hk_/);
    assert.equal(typeof inst.body.hook.secret, "string", "the new hook's secret is shown once");
    assert.equal(inst.body.readiness.ready, false);
    const wf = app.db.prepare("SELECT enabled, json FROM workflows WHERE id='ioc-enrichment'").get() as { enabled: number; json: string };
    assert.equal(wf.enabled, 0);
    assert.equal(JSON.parse(wf.json).trigger.hook, inst.body.hook.id);
    // A matching event on the new hook starts nothing while the workflow is disabled.
    app.ingress.ingest(app.ingress.hook(inst.body.hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"ip":"198.51.100.66"}'), authReason: "t", source: "t" });
    await app.engine.idle();
    assert.equal(count("runs"), 0);

    assert.equal((await call("POST", "/api/templates/ioc-enrichment/install", {})).status, 409, "a second install needs its own workflow_id");
    assert.equal((await call("POST", "/api/templates/ioc-enrichment/install", { workflow_id: "ioc-2", hook_id: "hk_nope" })).status, 422);
    const second = await call("POST", "/api/templates/ioc-enrichment/install", { workflow_id: "ioc-2", hook_id: inst.body.hook.id });
    assert.equal(second.status, 201);
    assert.equal(second.body.hook.secret, undefined, "an existing hook's secret is never echoed");
    assert.equal((await call("POST", "/api/templates/no-such/install", {})).status, 404);
    const listed = (await call("GET", "/api/templates")).body.templates.find((t: { id: string }) => t.id === "ioc-enrichment");
    assert.deepEqual([...listed.installed].sort(), ["ioc-2", "ioc-enrichment"], "every installed copy is traced to its template");

    // Enable is refused until ready, then allowed; disabling is always allowed.
    const refused = await call("PATCH", "/api/workflows/ioc-enrichment", { enabled: true });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error, "not_ready");
    assert.equal(refused.body.readiness.problems.length, 3);
    for (const n of ["ABUSEIPDB_KEY", "VT_API_KEY", "FIREWALL_URL"]) app.secrets.set(n, n === "FIREWALL_URL" ? "https://fw.example.com" : "k-000000");
    assert.deepEqual((await call("GET", "/api/workflows/ioc-enrichment/readiness")).body.problems, []);
    assert.equal((await call("PATCH", "/api/workflows/ioc-enrichment", { enabled: true })).status, 200);
    assert.equal((app.db.prepare("SELECT enabled FROM workflows WHERE id='ioc-enrichment'").get() as { enabled: number }).enabled, 1);
    assert.equal((await call("PATCH", "/api/workflows/ioc-2", { enabled: false })).status, 200);
    assert.equal((await call("PATCH", "/api/workflows/missing", { enabled: true })).status, 404);
    const acts = (app.db.prepare("SELECT action FROM audit WHERE action LIKE 'template.%' OR action LIKE 'workflow.enable%' ORDER BY seq").all() as { action: string }[]).map((r) => r.action);
    assert.deepEqual(acts, ["template.installed", "template.installed", "workflow.enable_refused", "workflow.enabled", "workflow.enabled"]);
    assert.equal(app.audit.verify().ok, true);
  } finally { await admin.close(); }
});

test("enabled implies ready: POST /api/workflows saves a not-ready workflow disabled, and disables an enabled one whose new version is not ready", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  const post = async (wf: unknown) => { const r = await fetch(`${admin.url}/api/workflows`, { method: "POST", headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: JSON.stringify(wf) }); return { status: r.status, body: (await r.json()) as any }; };
  const enabled = (id: string) => (app.db.prepare("SELECT enabled FROM workflows WHERE id=?").get(id) as { enabled: number }).enabled;
  try {
    const ready = { id: "a", name: "a", trigger: { hook: "*" }, steps: [{ id: "l", type: "log", message: "x" }] };
    const r1 = await post(ready);
    assert.equal(r1.status, 201);
    assert.equal(r1.body.enabled, true);
    assert.equal(enabled("a"), 1);
    const needsSecret = { ...ready, steps: [{ id: "h", type: "http", method: "POST", url: "{{ secrets.HOOK_URL }}" }] };
    const r2 = await post(needsSecret);
    assert.equal(r2.body.enabled, false);
    assert.deepEqual(r2.body.readiness.problems, ["secret HOOK_URL is not set"]);
    assert.equal(enabled("a"), 0, "the new version is not ready: disabled, not left running to fail");
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='workflow.disabled_not_ready'").get());
    const r3 = await post({ ...needsSecret, id: "b" });
    assert.equal(r3.body.enabled, false);
    assert.equal(enabled("b"), 0, "a new not-ready workflow starts disabled");
  } finally { await admin.close(); }
});
