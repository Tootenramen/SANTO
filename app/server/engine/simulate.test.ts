// PAR-5 simulate-before-enable: a draft and the live version replayed over stored events; the diff shows which events would
// now trigger, which steps run, and which outbound requests change. Nothing is sent; no run is created.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin, listen } from "../../tests/helpers.ts";

test("simulate: draft vs live over the last N events, diffed; sends nothing and creates no runs", async () => {
  const hits: string[] = [];
  const target = await listen((req, res) => { hits.push(req.url!); res.end("{}"); });
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const live = { id: "w", name: "w", trigger: { hook: hook.id, when: "event.body.severity == 'critical'" }, steps: [
      { id: "page", type: "http", method: "POST", url: `${target.url}/page`, body: { ip: "{{ event.body.ip }}" } }] };
    assert.equal(app.saveWorkflow(live).ok, true);
    app.db.prepare("UPDATE workflows SET enabled=0").run(); // store history without running it
    for (const sev of ["critical", "high", "low", "high"]) app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ severity: sev, ip: "198.51.100.1" })), authReason: "t", source: "t" });
    await app.engine.idle();
    // Draft: also page on high, and add a ticket step for non-critical.
    const draft = { ...live, trigger: { hook: hook.id, when: "event.body.severity == 'critical' || event.body.severity == 'high'" }, steps: [
      ...live.steps, { id: "ticket", type: "http", when: "event.body.severity != 'critical'", method: "POST", url: `${target.url}/ticket`, body: {} }] };
    const r = await fetch(`${admin.url}/api/workflows/simulate`, { method: "POST", headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: JSON.stringify({ workflow: draft, limit: 10 }) });
    assert.equal(r.status, 200);
    const sim = (await r.json()) as any;
    assert.equal(sim.events, 4);
    assert.deepEqual(sim.summary, { draft_triggered: 3, live_triggered: 1, draft_failed: 0, live_failed: 0, changed: 3 });
    const crit = sim.rows.find((x: any) => x.live.triggered);
    assert.deepEqual(crit.draft.path, ["page:succeeded", "ticket:skipped"]);
    assert.deepEqual(crit.live.path, ["page:succeeded"]);
    const high = sim.rows.find((x: any) => !x.live.triggered && x.draft.triggered);
    assert.deepEqual(high.draft.requests, [`POST ${target.url}/page`, `POST ${target.url}/ticket`]);
    const low = sim.rows.find((x: any) => !x.draft.triggered);
    assert.equal(low.changed, false);
    assert.deepEqual(hits, [], "nothing sent");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM runs").get() as { n: number }).n, 0);
    const bad = await fetch(`${admin.url}/api/workflows/simulate`, { method: "POST", headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: JSON.stringify({ workflow: { id: "x" } }) });
    assert.equal(bad.status, 422);
  } finally { await admin.close(); await target.close(); }
});

test("workflow history: every save is a version; rollback saves the old definition as a new version (append-only), gated", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as any }; };
  try {
    const v1 = { id: "w", name: "w", trigger: { hook: "*" }, steps: [{ id: "l", type: "log", message: "one" }] };
    await call("POST", "/api/workflows", v1);
    await call("POST", "/api/workflows", { ...v1, steps: [{ id: "l", type: "log", message: "two" }] });
    await call("POST", "/api/workflows", { ...v1, steps: [{ id: "h", type: "http", url: "{{ secrets.NOPE_URL }}" }] });
    const hist = await call("GET", "/api/workflows/w/versions");
    assert.deepEqual(hist.body.map((v: any) => v.version), [3, 2, 1]);
    assert.equal(hist.body[2].workflow.steps[0].message, "one");
    assert.equal((app.db.prepare("SELECT enabled FROM workflows").get() as { enabled: number }).enabled, 0, "v3 is not ready, so disabled");
    const rb = await call("POST", "/api/workflows/w/rollback", { version: 1 });
    assert.equal(rb.status, 200, JSON.stringify(rb.body));
    assert.equal(rb.body.version, 4);
    assert.equal(rb.body.rolled_back_to, 1);
    const cur = JSON.parse((app.db.prepare("SELECT json FROM workflows").get() as { json: string }).json);
    assert.equal(cur.steps[0].message, "one");
    assert.deepEqual((await call("GET", "/api/workflows/w/versions")).body.map((v: any) => v.version), [4, 3, 2, 1], "history is never rewritten");
    assert.equal((await call("POST", "/api/workflows/w/rollback", { version: 99 })).status, 404);
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='workflow.rolled_back'").get());
  } finally { await admin.close(); }
});

test("simulate: blast radius - requests and targets enabling would send, peak per hour vs the workflow's breaker", async () => {
  let now = 1_800_000_000_000;
  const app = makeApp({ now: () => now });
  const hook = app.createHook({ name: "edr", auth: "none" });
  for (const host of ["a", "b", "c", "d"]) { app.ingress.store(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host })), authReason: "t", source: "t" }); now += 60_000; }
  const draft = { id: "iso", name: "iso", trigger: { hook: hook.id }, limits: { max_actions_per_hour: 3 }, steps: [
    { id: "iso", type: "http", method: "POST", url: "https://edr.example.com/isolate/{{ event.body.host }}?reason=x" },
    { id: "page", type: "http", method: "POST", url: "https://pager.example.com/notify" },
  ] };
  const r = (await app.simulate(draft)) as any;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.blast_radius.requests, 8);
  assert.deepEqual(r.blast_radius.targets[0], { target: "POST pager.example.com/notify", count: 4 });
  assert.equal(r.blast_radius.targets.length, 5, "per-host isolate paths are separate targets, query dropped");
  assert.equal(r.blast_radius.peak_actions_per_hour, 8);
  assert.deepEqual(r.blast_radius.breaker, { max_actions_per_hour: 3, would_trip: true });
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM runs").get() as { n: number }).n, 0, "nothing ran");
});
