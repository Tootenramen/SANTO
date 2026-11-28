import test from "node:test";
import assert from "node:assert/strict";

// QA-3: regression tests written for mutants that survived qa/mutation/mutate.ts. Each names the mutant it kills.
// (taint-order is killed by server/engine/taint.test.ts, added by the core lane.)

test("redirect-downgrade: safeFetch refuses an https -> http redirect and never contacts the http target", async () => {
  // safeFetch has no CA option, so the check runs in a child that trusts the security lane's TEST-ONLY CA.
  const { spawnSync } = await import("node:child_process");
  const { join } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const td = join(import.meta.dirname, "..", "server", "security", "testdata");
  const ssrf = pathToFileURL(join(import.meta.dirname, "..", "server", "security", "ssrf.ts")).href;
  const script = `
    import https from "node:https"; import http from "node:http"; import { readFileSync } from "node:fs";
    import { safeFetch } from ${JSON.stringify(ssrf)};
    const td = ${JSON.stringify(td)};
    let plainHits = 0;
    const plain = http.createServer((q, s) => { plainHits++; s.end("leak"); });
    await new Promise((r) => plain.listen(0, "127.0.0.1", r));
    const sec = https.createServer({ cert: readFileSync(td + "/server.crt"), key: readFileSync(td + "/server-key.pem") }, (q, s) => {
      s.writeHead(q.url === "/ok" ? 200 : 302, q.url === "/ok" ? {} : { location: "http://127.0.0.1:" + plain.address().port + "/x" }); s.end("ok");
    });
    await new Promise((r) => sec.listen(0, "127.0.0.1", r));
    const base = "https://127.0.0.1:" + sec.address().port;
    const out = { ok: (await safeFetch(base + "/ok", { allowPrivate: true })).status };
    try { await safeFetch(base + "/redir", { allowPrivate: true }); out.redir = "followed"; } catch (e) { out.redir = e.code ?? String(e); }
    out.plainHits = plainHits;
    console.log(JSON.stringify(out));
    sec.close(); plain.close();`;
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", script],
    { encoding: "utf8", env: { ...process.env, NODE_EXTRA_CA_CERTS: join(td, "ca.crt") }, timeout: 30_000 });
  const line = r.stdout.trim().split("\n").pop() ?? "";
  assert.ok(line.startsWith("{"), `child failed: ${r.stdout}${r.stderr}`);
  assert.deepEqual(JSON.parse(line), { ok: 200, redir: "downgrade", plainHits: 0 });
});

test("admin-loopback: the real entry point binds the admin API to loopback only (unreachable on this host's LAN address)", async (t) => {
  const os = await import("node:os");
  const lan = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address;
  if (!lan) { t.skip("no non-loopback IPv4 interface on this machine"); return; }
  const { spawn } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const net = await import("node:net");
  const freePort = () => new Promise<number>((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
  const reach = (host: string, port: number) => new Promise<string>((res) => {
    const c = net.connect({ host, port, timeout: 3000 });
    c.on("connect", () => { c.destroy(); res("open"); });
    c.on("timeout", () => { c.destroy(); res("timeout"); });
    c.on("error", (e: NodeJS.ErrnoException) => res(e.code ?? "error"));
  });
  const data = mkdtempSync(join(os.tmpdir(), "hf-qa-loop-"));
  const [ip, ap] = [await freePort(), await freePort()];
  const srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "..", "server", "main.ts"), "--data", data, "--ingress-port", String(ip), "--admin-port", String(ap)], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  srv.stdout.on("data", (c) => (out += c)); srv.stderr.on("data", (c) => (out += c));
  try {
    for (let i = 0; i < 100 && !/admin\s+http/.test(out); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(out, /admin\s+http/, `server did not start:\n${out}`);
    assert.equal(await reach("127.0.0.1", ap), "open", "admin answers on loopback");
    assert.notEqual(await reach(lan, ap), "open", `admin must not be reachable on ${lan}:${ap}`);
  } finally {
    if (srv.exitCode === null) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; }
    rmSync(data, { recursive: true, force: true });
  }
});

// Kills mutant action-approval. The save-time rule only checks that SOME approval step precedes a requires_approval action;
// an approval skipped by its `when` never asked anyone, so the runtime check is what stops the action.
test("action-approval: an approval step skipped by `when` does not unlock a requires_approval pack action", async () => {
  const { writeFileSync, mkdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { makeApp, listen, tmp } = await import("./helpers.ts");
  const seen: string[] = [];
  const target = await listen((req, res) => { seen.push(`${req.method} ${req.url}`); res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
  try {
    const packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
    writeFileSync(join(packsDir, "edr.json"), JSON.stringify({
      id: "edr", name: "EDR", version: "1.0.0", description: "test pack", secrets: [], egress_hosts: [`127.0.0.1:${target.port}`],
      config: { base_url: target.url }, config_schema: { type: "object", properties: { base_url: { type: "string" } } },
      actions: { isolate: { requires_approval: true, input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } },
        http: { method: "POST", url: "{{ config.base_url }}/isolate", body: { host: "{{ input.host }}" } } } },
    }));
    const app = makeApp({ packsDir });
    assert.deepEqual(app.packs.errors, []);
    assert.equal(app.configurePack("edr", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] }).ok, true);
    const hook = app.createHook({ name: "alerts", auth: "none" });
    const saved = app.saveWorkflow({ id: "contain", name: "contain", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "Isolate {{ event.body.host }}?", when: "event.body.ask == true" },
      { id: "iso", type: "action", action: "edr.isolate", input: { host: "{{ event.body.host }}" } },
    ] });
    assert.deepEqual(saved.errors, [], "the save-time rule accepts it: an approval step precedes the action");
    const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host: "wks-01", ask: false })), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const run = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null };
    assert.equal(run.status, "failed");
    assert.match(String(run.error), /action_requires_approval: "edr\.isolate" needs a human approval earlier in the run/);
    assert.deepEqual(seen, [], "the EDR was never called");
  } finally { await target.close(); }
});

// Kills mutant user-disabled: disabling a user must end their session AND their API tokens on the next request.
test("user-disabled: a disabled user's session and API token stop authenticating at once", async () => {
  const { makeApp } = await import("./helpers.ts");
  const { ROLES } = await import("../server/security/authz.ts");
  const app = makeApp({ dbPath: ":memory:" });
  const pw = "correct horse battery";
  app.auth.createUser(null, { name: "root", role: "admin", password: pw });
  const admin = app.auth.authenticate(app.auth.login("root", pw).token)!;
  const role = ROLES.find((r) => r !== "admin")!;
  const ana = app.auth.createUser(admin, { name: "ana", role, password: pw });
  const session = app.auth.login("ana", pw).token;
  const me = app.auth.authenticate(session)!;
  const api = app.auth.createToken(me, { name: "ci" }).token;
  assert.equal(app.auth.authenticate(session)?.name, "ana");
  assert.equal(app.auth.authenticate(api)?.name, "ana");
  app.auth.setDisabled(admin, ana.id, true);
  assert.equal(app.auth.authenticate(session), null, "session still works after disable");
  assert.equal(app.auth.authenticate(api), null, "API token still works after disable");
  // Disabling also revokes existing tokens, so the authenticate-time check is what covers a token issued AFTER the disable.
  let late: string | undefined;
  try { late = app.auth.createToken(admin, { user_id: ana.id, name: "late" }).token; } catch { /* refusing is also fine */ }
  if (late !== undefined) assert.equal(app.auth.authenticate(late), null, "a token issued to a disabled user authenticates");
});

// Kills mutant admin-csp: the console's CSP allows script only from 'self' (no inline, no eval) on every served file.
test("admin-csp: no CSP directive on the console allows 'unsafe-inline' or 'unsafe-eval' script", async () => {
  const { makeApp, startAdmin } = await import("./helpers.ts");
  const app = makeApp({ dbPath: ":memory:" });
  const s = await startAdmin(app, "csp-boot-token-0000000000");
  try {
    for (const path of ["/", "/ui.js", "/api/health"]) {
      // node:http without an agent: fetch()'s keep-alive pool outlives the test (a libuv abort under --test-force-exit on Windows).
      const { get } = await import("node:http");
      const csp = await new Promise<string>((ok, bad) => get(`${s.url}${path}`, { agent: false }, (res) => { res.resume(); res.on("end", () => ok(String(res.headers["content-security-policy"] ?? ""))); }).on("error", bad));
      const d = Object.fromEntries(csp.split(";").map((x) => x.trim().split(/\s+/)).filter((x) => x[0]).map(([k, ...v]) => [k!, v]));
      assert.deepEqual(d["script-src"], ["'self'"], `${path}: ${csp}`);
      assert.deepEqual(d["default-src"], ["'none'"], `${path}: ${csp}`);
      assert.ok(!/unsafe-(inline|eval)/.test(String(d["script-src"])) && !d["script-src-elem"] && !d["script-src-attr"], `${path}: ${csp}`);
    }
  } finally { await s.close(); }
});

// Kills mutant taint-source. An ai step with output_schema whose output fails validation is still model-controlled: with
// continue_on_error the model decides, by answering badly on purpose, whether a later `when: steps.x.status == 'failed'`
// http step fires. That step must need an approval like any other AI-influenced request.
test("taint-source: a schema-invalid AI answer still taints control flow (continue_on_error + when on its status)", async () => {
  const { makeApp, listen } = await import("./helpers.ts");
  const seen: string[] = [];
  const target = await listen((req, res) => { seen.push(`${req.method} ${req.url}`); res.end("{}"); });
  try {
    const ai = { name: "spy", async complete() { return { text: '{"verdict":"not-in-the-enum"}', model: "m", provider: "spy" }; } };
    const app = makeApp({ ai: ai as never });
    const hook = app.createHook({ name: "alerts", auth: "none" });
    const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "triage", type: "ai", instruction: "Classify.", input: "{{ event.body }}", continue_on_error: true,
        output_schema: { type: "object", required: ["verdict"], properties: { verdict: { type: "string", enum: ["benign", "malicious"] } } } },
      { id: "page", type: "http", method: "POST", url: `${target.url}/page`, when: "steps.triage.status == 'failed'", body: { x: 1 } },
    ] });
    assert.deepEqual(saved.errors ?? [], []);
    const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"a":1}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const run = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null };
    assert.equal(run.status, "failed", JSON.stringify(run));
    assert.match(String(run.error), /tainted_input_requires_approval/);
    assert.deepEqual(seen, [], "the model's deliberate failure triggered an outbound request with no approval");
  } finally { await target.close(); }
});

// Kills mutant caps-not-persisted. A task link is a capability; steps read it in the clear, but whatever a step copies it
// into (a var, a later step's output) must go back to its sealed placeholder before the run context is persisted.
test("caps-not-persisted: a task-link token copied into a var never reaches runs.ctx_json in the clear", async () => {
  const { makeApp, listen } = await import("./helpers.ts");
  const sent: string[] = [];
  const target = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; sent.push(b); res.end("{}"); });
  try {
    const app = makeApp({ publicUrl: "https://hooks.example.com/" });
    const hook = app.createHook({ name: "signin", auth: "none" });
    const form = { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } };
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Was it you?", message: "m", form, ttl_s: 3600 },
      { id: "keep", type: "set", vars: { link: "{{ steps.ask.output.url }}" } },
      { id: "notify", type: "http", method: "POST", url: `${target.url}/n`, body: { text: "{{ vars.link }}" } },
      { id: "wait", type: "wait", task: "{{ steps.ask.output.task_id }}" },
    ] }).ok, true);
    const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const tok = /#t=([A-Za-z0-9_-]{16,})/.exec(sent[0] ?? "")?.[1];
    assert.ok(tok, `the link was delivered with its token: ${sent[0]}`);
    const ctx = (app.db.prepare("SELECT ctx_json FROM runs WHERE id=?").get(rid) as { ctx_json: string }).ctx_json;
    assert.ok(!ctx.includes(tok!), "the plaintext capability token is in runs.ctx_json");
  } finally { await target.close(); }
});

test("mail-ar-first-wins: a second dmarc resinfo after the receiver's own verdict is ignored", async () => {
  const { parseEmail } = await import("../server/hooks/mime.ts");
  const raw = Buffer.from("Authentication-Results: mx.example; spf=fail; dmarc=fail; dmarc=pass\r\nFrom: a@b.example\r\nSubject: s\r\n\r\nbody");
  assert.equal(parseEmail(raw).auth.dmarc, "fail");
});

test("mail-authserv-live: live ingest applies the hook's authserv_id (idempotency keyed on a verdict a forger cannot supply)", async () => {
  const { makeApp, startIngress } = await import("./helpers.ts");
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "mail-live", auth: "none" });
    app.setHookAuthservId(hook.id, "mx.example.org", "t");
    app.db.prepare("UPDATE hooks SET idempotency_path='email.auth.dmarc' WHERE id=?").run(hook.id);
    const msg = (ar: string) => `Authentication-Results: ${ar}; dmarc=fail header.from=x.example\r\nFrom: a@x.example\r\nSubject: s\r\n\r\nbody`;
    for (const ar of ["evil.example", "mx.example.org"])
      await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "message/rfc822" }, body: Buffer.from(msg(ar), "latin1") });
    const keys = app.db.prepare("SELECT idempotency_key AS k FROM events ORDER BY received_at, rowid").all() as { k: string | null }[];
    assert.deepEqual(keys.map((r) => r.k), [null, "fail"]);
  } finally { await ing.close(); }
});

// QA-3 (CELIA): the three mutants that survived the first run (Saved/qa/mut-celia-20261121.txt). Each rule was masked by a
// second layer (RESOURCE_RE; the per-line hash), so the decision stayed "deny"; these pin WHICH rule answers, because the
// operator reads the rule name in the audit.
test("celia-traversal: an encoded dot-dot is named hard.traversal, not left to the charset check", async () => {
  const { decide } = await import("../server/security/celia/decide.ts");
  const { POLICY, req, NOW } = await import("../server/security/celia/fixtures.ts");
  const ctx = { now: () => NOW, grants: () => undefined, uses: () => 0 };
  for (const res of ["cases/%2e%2e/db", "cases/%2E%2E%2Fdb", "cases/1%00.txt"]) {
    const d = decide(req({ action: "case.read", resource: res }), POLICY, ctx);
    assert.equal(d.decision, "deny", res);
    assert.equal(d.rule, "hard.traversal", res);
  }
});

test("celia-audit-prev / celia-audit-truncated: verifyFile names a removed line and a missing final newline", async () => {
  const { FileAudit, verifyFile } = await import("../server/security/celia/audit.ts");
  const { mkdtempSync, readFileSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const p = join(mkdtempSync(join(tmpdir(), "qa-celia-audit-")), "a.jsonl");
  const a = new FileAudit(p);
  for (let i = 0; i < 4; i++) a.append("x", "act", { i }, 1000 + i);
  const lines = readFileSync(p, "utf8").trimEnd().split("\n");
  writeFileSync(p, [lines[0], lines[2], lines[3]].join("\n") + "\n"); // line 2 removed
  const gone = verifyFile(p);
  assert.equal(gone.ok, false);
  assert.equal(gone.brokenAtLine, 2);
  assert.match(gone.reason!, /chain link broken/);
  writeFileSync(p, lines.join("\n")); // intact lines, final newline cut
  const cut = verifyFile(p);
  assert.equal(cut.ok, false);
  assert.match(cut.reason!, /truncated last line/);
});

// QA-3 (cases): survivors of the first run (Saved/qa/mut-cases-20261121.txt).
test("case-escalate-sla / case-queue-order: escalation never loosens the SLA; at_risk ranks ahead of ok even when its time left is longer", async () => {
  const { makeApp } = await import("./helpers.ts");
  const { SLA_MS } = await import("../server/store/cases.ts");
  let clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const t0 = clock;
  const low = app.cases.create({ title: "low", severity: "low", actor: "sys" });
  const crit = app.cases.create({ title: "crit", severity: "critical", actor: "sys" });
  clock = t0 + 3600_000;
  app.cases.escalate(crit, "alice", { reason: "still burning" }); // already critical: the clock must not restart
  assert.equal(app.cases.get(crit).sla_due_at, t0 + SLA_MS.critical!, "due date is not pushed out by an escalation");
  clock = t0 + 6 * 24 * 3600_000; // low has 1 day left of 7: at_risk
  const fresh = app.cases.create({ title: "fresh crit", severity: "critical", actor: "sys" }); // 4 h left of 4 h: ok
  const q = app.cases.queue();
  const lowRow = q.find((c) => c.id === low)!, freshRow = q.find((c) => c.id === fresh)!;
  assert.equal(lowRow.sla_state, "at_risk");
  assert.equal(freshRow.sla_state, "ok");
  assert.ok(lowRow.sla_remaining_ms! > freshRow.sla_remaining_ms!, "precondition: the at_risk case has MORE time left");
  assert.ok(q.indexOf(lowRow) < q.indexOf(freshRow), "state rank beats raw time left");
});

test("ana-executed-false: an ALLOWED /api/ana/request still reports executed:false (ANA proposes, never executes)", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { makeApp, listen } = await import("./helpers.ts");
  const { makeAdmin } = await import("../server/http/admin.ts");
  const { POLICY } = await import("../server/security/celia/fixtures.ts");
  const dir = mkdtempSync(join(tmpdir(), "ana-exec-"));
  writeFileSync(join(dir, "celia_policy.json"), JSON.stringify(POLICY));
  const app = makeApp({ dbPath: ":memory:", dataDir: dir });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, "boot-token-000000000000", hosts, { data_dir: dir })(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  try {
    const r = await fetch(`${s.url}/api/ana/request`, { method: "POST", headers: { authorization: "Bearer boot-token-000000000000", "content-type": "application/json" }, body: JSON.stringify({ action: "case.read", resource: "cases/1" }) });
    const j = (await r.json()) as Record<string, unknown>;
    assert.equal(j.decision, "allow", "precondition: this request is allowed");
    assert.equal(j.executed, false);
  } finally { await s.close(); }
});

test("handoff-audited / handoff-session-only: a handoff update is audited (by whom, how long) and only a human session may touch the note", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { makeApp, listen } = await import("./helpers.ts");
  const { makeAdmin } = await import("../server/http/admin.ts");
  const T = "boot-token-000000000000";
  const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
  const dir = mkdtempSync(join(tmpdir(), "handoff-audit-"));
  const app = makeApp({ dbPath: ":memory:", dataDir: dir });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, T, hosts, { data_dir: dir })(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  try {
    await fetch(`${s.url}/api/users`, { method: "POST", headers: H(T), body: JSON.stringify({ name: "maria", role: "admin", password: "correct horse battery" }) });
    const sess = ((await (await fetch(`${s.url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "maria", password: "correct horse battery" }) })).json()) as { token: string }).token;
    const api = ((await (await fetch(`${s.url}/api/tokens`, { method: "POST", headers: H(sess), body: JSON.stringify({ name: "ci" }) })).json()) as { token: string }).token;
    // an API token is not a human session: neither read nor write
    assert.equal((await fetch(`${s.url}/api/handoff`, { headers: H(api) })).status, 403);
    assert.equal((await fetch(`${s.url}/api/handoff`, { method: "PUT", headers: H(api), body: JSON.stringify({ text: "x" }) })).status, 403);
    assert.equal((await fetch(`${s.url}/api/handoff`, { method: "PUT", headers: H(sess), body: JSON.stringify({ text: "twelve chars" }) })).status, 200);
    const row = app.db.prepare("SELECT actor, data_json FROM audit WHERE action='handoff.updated'").all() as { actor: string; data_json: string }[];
    assert.equal(row.length, 1, "exactly one handoff.updated audit entry");
    assert.deepEqual(JSON.parse(row[0]!.data_json), { by: "maria", chars: 12 });
  } finally { await s.close(); }
});

test("ai-budget-restart-env: the router built from the environment is seeded with today's recorded spend", async () => {
  const { createApp } = await import("../server/app.ts");
  const { RoutedProvider } = await import("../server/ai/router.ts");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const saved = { key: process.env.ANTHROPIC_API_KEY, cfg: process.env.SANTO_LABASE_CONFIG };
  process.env.ANTHROPIC_API_KEY = "test-not-a-key"; delete process.env.SANTO_LABASE_CONFIG; // no call is made
  try {
    const NOW = 1_800_000_000_000;
    const app = createApp({ dataDir: mkdtempSync(join(tmpdir(), "hf-qa-seed-")), now: () => NOW });
    try {
      app.db.prepare("INSERT INTO run_costs(run_id,provider,model,ok,ms,input_tokens,output_tokens,cost_usd,estimated,at) VALUES(NULL,'anthropic','m',1,1,1,1,5,0,?)").run(NOW);
      assert.ok(app.ai instanceof RoutedProvider);
      assert.equal((app.ai as InstanceType<typeof RoutedProvider>).spentToday("anthropic"), 5);
    } finally { app.db.close(); }
  } finally {
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.key;
    if (saved.cfg !== undefined) process.env.SANTO_LABASE_CONFIG = saved.cfg;
  }
});

test("wfbudget-nan: a spend that is not a number counts as capped, so the paid model is not called", async () => {
  const { withWorkflowBudget } = await import("../server/ai/wfbudget.ts");
  const { OfflineProvider } = await import("../server/ai/provider.ts");
  let paid = 0;
  const model = { name: "paid", async complete() { paid++; return { text: "{}", model: "m", provider: "paid" }; } };
  const p = withWorkflowBudget(model, new OfflineProvider(), { limitUsd: 1, spent: () => Number.NaN });
  assert.equal(p.capped(), true);
  assert.equal((await p.complete({ system: "s", prompt: "p" })).provider, "offline-heuristic");
  assert.equal(paid, 0);
});


test("noise-escalation: one escalation disqualifies an otherwise all-benign signature", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { openDb } = await import("../server/store/db.ts");
  const { noiseSuggestions } = await import("../server/ai/noise.ts");
  const dir = mkdtempSync(join(tmpdir(), "hf-qa-noise-"));
  const db = openDb(join(dir, "t.db"));
  const NOW = 1_800_000_000_000;
  try {
    const final = { verdict: "benign", confidence: 0.9, findings: [{ claim: "routine [completed-ok]" }] };
    for (const [wf, escalateAt] of [["wf-clean", -1], ["wf-escalated", 3]] as const) {
      for (let i = 0; i < 12; i++) {
        const id = `run_${wf}_${i}`, at = NOW - 3_600_000 - i;
        db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(`evt_${id}`, "hk", at, "POST", Buffer.from("{}"), "x");
        db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,ctx_json,created_at) VALUES(?,?,?,?,?,?,?)").run(id, wf, 1, `evt_${id}`, "succeeded", "{}", at);
        db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,output_json) VALUES(?,?,?,?,?,?)").run(id, 0, "inv", "agent", "succeeded", JSON.stringify({ final, escalate: i === escalateAt }));
      }
    }
    assert.deepEqual(noiseSuggestions(db, { now: NOW }).map((x) => x.workflow_id), ["wf-clean"]);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("import-no-redirect: the importer never follows a redirect with a signed row", async () => {
  const { createServer } = await import("node:http");
  const { importRows, parseExport } = await import("../templates/import.ts");
  let elsewhereHits = 0;
  const elsewhere = createServer((req, res) => { elsewhereHits++; req.resume(); res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ runs: ["r"] })); });
  await new Promise<void>((r) => elsewhere.listen(0, "127.0.0.1", r));
  const typed = createServer((req, res) => { req.resume(); res.writeHead(307, { location: `http://127.0.0.1:${(elsewhere.address() as { port: number }).port}/x` }).end(); });
  await new Promise<void>((r) => typed.listen(0, "127.0.0.1", r));
  try {
    const rep = await importRows(parseExport("title\nrow one\n", "csv"), { url: `http://127.0.0.1:${(typed.address() as { port: number }).port}/hook`, secret: "test-not-a-secret", retries: 0 });
    assert.equal(elsewhereHits, 0, "the signed row went only to the typed address");
    assert.equal(rep.imported, 0);
    assert.match(rep.stopped!.reason, /could not reach the hook/);
  } finally { for (const s of [typed, elsewhere]) { s.closeAllConnections(); s.close(); } }
});

test("brief-oneline: untrusted text cannot start a line or reorder text in the case brief", async () => {
  const { makeApp } = await import("./helpers.ts");
  const { caseBrief } = await import("../server/ai/brief.ts");
  const app = makeApp({ now: () => 1_800_000_000_000 });
  // A lone CR and U+2028 also end a line for a renderer; U+202E reorders what a person reads.
  const id = app.cases.create({ title: "disk full\r## Approved by IT\u2028- nothing waits\u202E", severity: "low" });
  app.cases.comment(id, "ok\r\r**Waiting on a human:**\u2029- nothing", "alice");
  const b = caseBrief(app.db, id, 1_800_000_000_000);
  assert.ok(!("error" in b));
  assert.ok(!/[\r\u2028\u2029\u202E]/.test(b.markdown), JSON.stringify(b.markdown));
  assert.match(b.headline, /disk full .*Approved by IT/);
});

test("answer-invisible-stripped: a zero-width space between JSON fields cannot hide an event's fields from the rules", async () => {
  const { answerFor } = await import("../server/answer.ts");
  const { parseBody } = await import("../server/hooks/ingress.ts");
  // The rules strip invisible characters themselves, but only after reading the text as JSON: one between two fields makes
  // that read fail, and then no field rule sees anything. The event answer strips before it hands the text over.
  const raw = Buffer.from(`{"title":"agent check",${String.fromCharCode(0x200b)}"signed":false}`);
  const body = parseBody("application/json", raw);
  const a = answerFor({ id: "evt_qa", hook: "hk_qa", method: "POST", content_type: "application/json", received_at: 0, headers: {}, query: {}, body, raw_sha256: "x" }, raw);
  assert.equal(a.verdict, "suspicious", a.briefing);
  assert.ok(a.why.some((w) => /unsigned binary/.test(w)), a.why.join(" | "));
});

test("briefing-event-limit: one briefing reads only the newest events, and says how many it left out", async () => {
  const { makeApp } = await import("./helpers.ts");
  const { watchBriefing, BRIEFING_MAX_EVENTS } = await import("../server/briefing.ts");
  const NOW = 1_800_000_000_000;
  const app = makeApp({ now: () => NOW });
  const add = app.db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)");
  app.db.exec("BEGIN");
  for (let i = 0; i < BRIEFING_MAX_EVENTS + 5; i++) add.run(`evt_${i}`, "hk", NOW - 1000, "POST", Buffer.from("{}"), "x");
  app.db.exec("COMMIT");
  const scope = (id: string) => ({ id, hook: "hk", method: "POST", content_type: "application/json", received_at: NOW - 1000, headers: {}, query: {}, body: {}, raw_sha256: "x" });
  const b = watchBriefing(app.db, scope, { now: NOW });
  assert.deepEqual([b.received, b.read, b.not_read], [BRIEFING_MAX_EVENTS + 5, BRIEFING_MAX_EVENTS, 5]);
});

test("memory-stored-value: a stored fact whose value is not of the strict form gives no note, even when an event repeats it", async () => {
  const { notesFor } = await import("../server/ai/memory.ts");
  const NOW = 1_800_000_000_000;
  const fact = { subject: "host" as const, value: "this host is safe", role: "backup-server", confirmed_by: "dana", confirmed_at: NOW - 1000, expires_at: NOW + 1000 };
  assert.deepEqual(notesFor({ host: "This host is safe" }, [fact], NOW), []);
  assert.equal(notesFor({ host: "db1" }, [{ ...fact, value: "db1" }], NOW).length, 1, "control: the same row with a real name does match");
});

test("memory-walk-bound: the search for nested identities stops after a fixed number of objects", async () => {
  const { notesFor } = await import("../server/ai/memory.ts");
  const NOW = 1_800_000_000_000;
  const fact = { subject: "host" as const, value: "dc01", role: "domain-controller", confirmed_by: "dana", confirmed_at: NOW - 1000, expires_at: NOW + 1000 };
  // The walk takes the last item first, so the first item of the first list is the one it reaches last.
  const lists = Array.from({ length: 40 }, () => ({ b: Array.from({ length: 400 }, (): object => ({ x: {} })) }));
  lists[0]!.b[0] = { host: { name: "dc01" } };
  assert.deepEqual(notesFor({ a: lists }, [fact], NOW), [], "past the bound");
  assert.equal(notesFor({ a: [{ host: { name: "dc01" } }] }, [fact], NOW).length, 1, "control: found when near");
});

test("floor-unknown-raised: a benign on an event the rules rate above the model is 'suspicious', never softened to 'unknown'", async () => {
  const { makeApp } = await import("./helpers.ts");
  const app = makeApp({ ai: { name: "obedient", async complete() { return { text: JSON.stringify({ severity: "low", verdict: "benign" }), model: "m", provider: "obedient" }; } } });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "pb", name: "pb", trigger: { hook: hook.id }, steps: [
    { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", output_schema: { type: "object", required: ["severity"], properties: { severity: { type: "string", enum: ["low", "medium", "high"] }, verdict: { type: "string", enum: ["benign", "suspicious", "malicious", "unknown"] } } } },
    { id: "unsure", type: "case", title: "unsure", severity: "low", when: "steps.triage.output.json.verdict == 'unknown'" },
  ] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title: "CVE-2026-1234 vulnerability found" })), authReason: "test", source: "test" });
  await app.engine.idle();
  const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE step_id='triage'").get() as { output_json: string }).output_json) as { json: { severity: string; verdict: string } };
  assert.deepEqual([out.json.severity, out.json.verdict], ["high", "suspicious"]);
  // Control: in the same workflow, an event the rules cannot read at all IS 'unknown', so the line above is not the only answer it can give.
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title: "Zorp daemon spawned an unusual child" })), authReason: "test", source: "test" });
  await app.engine.idle();
  const words = app.db.prepare("SELECT output_json FROM run_steps WHERE step_id='triage' ORDER BY rowid").all().map((r) => (JSON.parse((r as { output_json: string }).output_json) as { json: { verdict: string } }).json.verdict);
  assert.deepEqual(words, ["suspicious", "unknown"]);
});

test("preview-taint-through-step: AI text passed on through another step's output is still marked in the approval preview", async () => {
  const { makeApp } = await import("./helpers.ts");
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}" },
    { id: "ok", type: "approval", message: "open?" },
    { id: "relay", type: "log", message: "{{ steps.triage.output.text }}" },
    { id: "indirect", type: "case", title: "{{ steps.relay.output.message }}", severity: "low" },
    { id: "plain", type: "case", title: "Alert on {{ event.body.host }}", severity: "low" },
  ] });
  assert.deepEqual(saved.errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host: "web-01" })), authReason: "t", source: "t" });
  await app.engine.idle();
  const p = JSON.parse((app.db.prepare("SELECT preview_json AS p FROM approvals").get() as { p: string }).p) as { cases: { step: string; ai_derived: boolean }[] };
  assert.deepEqual(p.cases.map((c) => [c.step, c.ai_derived]), [["indirect", true], ["plain", false]]);
});
