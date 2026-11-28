import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { makeApp, startIngress, startAdmin, listen, post, signedHeaders } from "./helpers.ts";
import type { AIProvider } from "../server/ai/provider.ts";

const count = (app: ReturnType<typeof makeApp>, sql: string, ...p: string[]) => (app.db.prepare(sql).get(...p) as { n: number }).n;

test("universal listener: auth, replay window, idempotency, size and rate limits, any content type", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "t" });
    const url = `${ing.url}${hook.url}`;
    const payload = { user: { email: "a@x.io" }, n: 1 };

    const ok = await post(url, payload, signedHeaders(hook.secret!, payload));
    assert.equal(ok.status, 202);
    const row = app.db.prepare("SELECT body, body_sha256 FROM events WHERE id=?").get(ok.json.event_id as string) as { body: Uint8Array; body_sha256: string };
    assert.equal(Buffer.from(row.body).toString(), JSON.stringify(payload), "stored raw and unmodified");
    assert.equal(row.body_sha256, createHash("sha256").update(JSON.stringify(payload)).digest("hex"));
    const shape = JSON.parse((app.ingress.hook(hook.id)!).shape_json);
    assert.deepEqual(shape["$.user.email"], ["string"], "payload shape learned");

    const before = count(app, "SELECT COUNT(*) n FROM events");
    assert.equal((await post(url, payload)).status, 401, "unsigned");
    assert.equal((await post(url, payload, { "x-santo-signature": "t=1,v1=" + "0".repeat(64) })).status, 401, "bad signature");
    assert.equal((await post(url, payload, signedHeaders(hook.secret!, payload, Math.floor(Date.now() / 1000) - 3600))).status, 401, "stale timestamp (replay)");
    assert.equal(count(app, "SELECT COUNT(*) n FROM events"), before, "rejected requests store nothing");
    assert.ok(count(app, "SELECT COUNT(*) n FROM audit WHERE action='hook.rejected'") >= 3);

    const k = { "idempotency-key": "abc-1" };
    const a = await post(url, payload, { ...signedHeaders(hook.secret!, payload), ...k });
    const b = await post(url, payload, { ...signedHeaders(hook.secret!, payload), ...k });
    assert.equal(a.status, 202); assert.equal(b.status, 200);
    assert.equal(b.json.duplicate, true); assert.equal(b.json.event_id, a.json.event_id);

    for (const [ct, raw] of [["text/plain", "hello world"], ["application/x-www-form-urlencoded", "a=1&b=2"], ["application/octet-stream", "\u0000\u0001\u0002"]] as const) {
      const r = await fetch(url, { method: "POST", headers: { "content-type": ct, ...signedHeaders(hook.secret!, raw) }, body: raw });
      assert.equal(r.status, 202, ct);
    }
    assert.equal((await fetch(url)).status, 405);
    assert.equal((await fetch(`${ing.url}/hook/hk_nope`, { method: "POST", body: "{}" })).status, 404);

    const small = app.createHook({ name: "small", max_body: 1024 });
    const big = "x".repeat(5000);
    assert.equal((await post(`${ing.url}${small.url}`, big, signedHeaders(small.secret!, big))).status, 413);

    const slow = app.createHook({ name: "slow", rate_per_min: 2 });
    const s = (i: number) => post(`${ing.url}${slow.url}`, { i }, signedHeaders(slow.secret!, { i }));
    assert.deepEqual([(await s(1)).status, (await s(2)).status, (await s(3)).status], [202, 202, 429]);
  } finally { await ing.close(); }
});

const TRIAGE = { id: "triage", type: "ai", instruction: "Triage this security event. Reply as JSON with summary, severity, indicators.", input: "{{ event.body }}", expect_keys: ["severity", "summary"] };

test("AI output is untrusted: tainted http is blocked without approval, allowed after a human approves, secrets stay masked", async () => {
  const seen: { auth?: string; body: string }[] = [];
  const target = await listen((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { seen.push({ auth: req.headers.authorization, body: b }); res.end('{"ok":true}'); }); });
  const prompts: string[] = [];
  const ai: AIProvider = { name: "spy", async complete(r) { prompts.push(r.prompt); return { text: JSON.stringify({ summary: "s", severity: "high", indicators: [] }), model: "m", provider: "spy" }; } };
  const app = makeApp({ ai });
  try {
    app.secrets.set("CHAT_TOKEN", "super-secret-token-value");
    const hook = app.createHook({ name: "alerts", auth: "none" });
    const notify = { id: "notify", type: "http", method: "POST", url: `${target.url}/notify`, headers: { authorization: "Bearer {{ secrets.CHAT_TOKEN }}" }, body: { sev: "{{ steps.triage.output.json.severity }}" } };
    assert.equal(app.saveWorkflow({ id: "unsafe", name: "no approval", trigger: { hook: hook.id }, steps: [TRIAGE, notify] }).ok, true);
    assert.equal(app.saveWorkflow({ id: "safe", name: "with approval", trigger: { hook: hook.id, when: "event.body.sev == 'high'" }, steps: [TRIAGE, { id: "ask", type: "approval", message: "Notify about {{ event.body.who }}?" }, notify, { id: "kase", type: "case", title: "Alert {{ event.body.who }}", severity: "{{ steps.triage.output.json.severity }}", tags: ["auto"] }] }).ok, true);

    const evt = { who: "bob@example.com", sev: "high", ip: "203.0.113.7" };
    const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(evt)), authReason: "test", source: "test" });
    assert.equal(r.runs.length, 2);
    await app.engine.idle();

    const runs = app.db.prepare("SELECT id, workflow_id, status, error FROM runs").all() as { id: string; workflow_id: string; status: string; error: string }[];
    const unsafe = runs.find((x) => x.workflow_id === "unsafe")!;
    const safe = runs.find((x) => x.workflow_id === "safe")!;
    assert.equal(unsafe.status, "failed");
    assert.match(unsafe.error, /tainted_input_requires_approval/);
    assert.equal(seen.length, 0, "nothing was sent before approval");
    assert.equal(safe.status, "waiting_approval");

    assert.ok(prompts[0]!.includes("<untrusted_data>"), "event is fenced as data");
    assert.ok(!prompts[0]!.includes("bob@example.com") && !prompts[0]!.includes("203.0.113.7"), "identifiers are pseudonymized before the model sees them");

    const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(safe.id) as { id: string };
    assert.equal(app.engine.decide(apr.id, "approved", "alice", "ok").ok, true);
    assert.equal(app.engine.decide(apr.id, "approved", "alice").ok, false, "decisions are final");
    await app.engine.idle();

    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(safe.id) as { status: string }).status, "succeeded");
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.auth, "Bearer super-secret-token-value", "secret resolved at send time");
    assert.deepEqual(JSON.parse(seen[0]!.body), { sev: "high" });
    const steps = JSON.stringify(app.db.prepare("SELECT input_json, output_json FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all());
    assert.ok(!steps.includes("super-secret-token-value"), "secret never recorded");
    assert.ok(steps.includes("***"));
    assert.equal(count(app, "SELECT COUNT(*) n FROM cases WHERE severity='high'"), 1);
    assert.equal(app.audit.verify().ok, true);
  } finally { await target.close(); }
});

test("rejection ends the run; trigger conditions filter; bad workflows are refused", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id, when: "event.body.sev == 'high'" }, steps: [{ id: "a", type: "approval", message: "go?" }, { id: "b", type: "log", message: "after" }] }).ok, true);
  const send = (b: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(b)), authReason: "t", source: "t" });
  assert.equal(send({ sev: "low" }).runs.length, 0);
  const run = send({ sev: "high" }).runs[0]!;
  await app.engine.idle();
  const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(run) as { id: string };
  assert.equal(app.engine.decide(apr.id, "rejected", "alice", "nope").ok, true);
  await app.engine.idle();
  assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "rejected");
  assert.equal(count(app, "SELECT COUNT(*) n FROM run_steps WHERE step_id='b'"), 0, "steps after a rejection never run");

  for (const bad of [
    { id: "x", name: "x", trigger: { hook: "*" }, steps: [{ id: "s", type: "shell", cmd: "rm -rf /" }] },
    { id: "x", name: "x", trigger: { hook: "*" }, steps: [{ id: "s", type: "log", message: "{{ process.exit() }}" }] },
    { id: "x", name: "x", trigger: { hook: "*" }, steps: [{ id: "s", type: "log" }, { id: "s", type: "log" }] },
    { id: "BAD ID", name: "x", trigger: { hook: "*" }, steps: [{ id: "s", type: "log" }] },
    { id: "x", name: "x", trigger: { hook: "*" }, steps: [] },
  ]) assert.equal(app.saveWorkflow(bad).ok, false, JSON.stringify(bad));
});

test("replay re-runs a stored event; failed http steps fail the run; http to private hosts is refused by default", async () => {
  const app = makeApp({ allowPrivate: false });
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "call", type: "http", url: "http://169.254.169.254/latest/meta-data" }] });
  const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  const run = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(r.runs[0]!) as { status: string; error: string };
  assert.equal(run.status, "failed");
  assert.match(run.error, /blocked address/);
  const again = app.engine.onEvent(app.ingress.scopeOf(r.event_id)!);
  assert.equal(again.length, 1);
  await app.engine.idle();
});

test("admin API: token, host check, hook secret shown once, workflow validation, approvals, audit verify", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "tok-123");
  const H = { authorization: "Bearer tok-123", "content-type": "application/json" };
  const call = async (method: string, path: string, body?: unknown, headers = H) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    assert.equal((await call("GET", "/api/hooks", undefined, { authorization: "Bearer wrong" } as never)).status, 401);
    assert.equal((await call("GET", "/api/hooks", undefined, {} as never)).status, 401);
    // fetch() ignores a custom Host header, so use a raw request to exercise the DNS-rebinding check.
    const rebinding = await new Promise<number>((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port: admin.port, path: "/api/health", headers: { authorization: "Bearer tok-123", host: "evil.example" } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      r.on("error", reject); r.end();
    });
    assert.equal(rebinding, 421, "a foreign Host header is refused");

    const created = await call("POST", "/api/hooks", { name: "api hook" });
    assert.equal(created.status, 201);
    assert.ok(created.json.secret && created.json.url);
    const list = await call("GET", "/api/hooks");
    assert.ok(!JSON.stringify(list.json).includes(created.json.secret), "secret is never listed again");

    const wf = await call("POST", "/api/workflows", { id: "w1", name: "w", trigger: { hook: created.json.id }, steps: [{ id: "ask", type: "approval", message: "ok?" }] });
    assert.equal(wf.status, 201);
    assert.equal((await call("POST", "/api/workflows", { id: "w2", name: "w", trigger: { hook: "*" }, steps: [{ id: "s", type: "nope" }] })).status, 422);

    const test = await call("POST", `/api/hooks/${created.json.id}/test`, { body: { a: 1 } });
    assert.equal(test.status, 202);
    await app.engine.idle();
    const pending = await call("GET", "/api/approvals");
    assert.equal(pending.json.length, 1);
    assert.equal((await call("POST", `/api/approvals/${pending.json[0].id}`, { decision: "maybe" })).status, 422);
    assert.equal((await call("POST", `/api/approvals/${pending.json[0].id}`, { decision: "approved", by: "alice" })).status, 200);
    await app.engine.idle();
    const runs = await call("GET", "/api/runs");
    assert.equal(runs.json[0].status, "succeeded");

    await call("POST", "/api/secrets", { name: "K", value: "v" });
    assert.deepEqual((await call("GET", "/api/secrets")).json, ["K"]);
    assert.equal((await call("GET", "/api/audit/verify")).json.ok, true);

    const html = await fetch(`${admin.url}/`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  } finally { await admin.close(); }
});
