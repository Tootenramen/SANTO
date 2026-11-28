// Security posture check (security lane): each weakening configuration produces exactly its finding, a hardened install produces
// none, and the CLI exit codes let a deploy script gate on it.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, tmp } from "../../tests/helpers.ts";
import { posture, formatPosture, POSTURE_LIMITS } from "./posture.ts";

const DAY = 86_400_000;
const ids = (p: ReturnType<typeof posture>) => p.findings.map((f) => f.id).sort();
const wf = (id: string, hook: string, extra: Record<string, unknown> = {}) => ({ id, name: id, trigger: { hook }, steps: [{ id: "a", type: "http", method: "POST", url: "https://api.example.com/x" }], ...extra });

/** A hardened install: two admins + an approver, a signed hook, an allowlisted workflow, a scoped secret. */
function hardened() {
  const app = makeApp();
  app.auth.createUser(null, { name: "ana", role: "admin", password: "correct horse battery" }); // the first user needs no principal
  const ana = app.auth.authenticate(app.auth.login("ana", "correct horse battery").token)!;
  for (const [name, role] of [["bo", "admin"], ["cy", "approver"]] as const) app.auth.createUser(ana, { name, role, password: "correct horse battery" });
  const hook = app.createHook({ name: "edr" });
  assert.deepEqual(app.saveWorkflow(wf("w-ok", hook.id, { egress: { allow: ["api.example.com"] }, separation_of_duties: true })).errors, []);
  app.secrets.set("SLACK_TOKEN", "xoxb-1", { workflows: ["w-ok"] });
  return app;
}

test("posture: a fresh install is told to create its first user; a hardened one has no findings", () => {
  const fresh = makeApp();
  const p = posture({ db: fresh.db, env: {} });
  assert.deepEqual(ids(p), ["users.none"]);
  assert.equal(p.ok, false, "a high finding means action needed");
  assert.match(formatPosture(p), /\[HIGH\] users\.none \(A8\)/);

  const app = hardened();
  const q = posture({ db: app.db, env: {} });
  assert.deepEqual(q.findings, [], formatPosture(q));
  assert.equal(q.ok, true);
  for (const c of ["audit.chain", "users", "approvals.separation_of_duties", "ingress.transport", "hooks.auth", "hooks.secret_age", "egress.allowlist", "tokens", "secrets.scopes"]) assert.ok(q.checked.includes(c), c);
});

test("posture: exposure, open hooks, open egress (even nested), lone approver and unscoped secrets each raise their finding", () => {
  const app = makeApp();
  app.auth.createUser(null, { name: "solo", role: "admin", password: "correct horse battery" });
  const open = app.createHook({ name: "unauth", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w-nested", name: "n", trigger: { hook: open.id }, separation_of_duties: true,
    steps: [{ id: "each", type: "foreach", items: "{{ event.body.ips }}", do: { type: "http", method: "POST", url: "https://x.example.com/" } }] }).errors, []);
  app.secrets.set("ANY", "v");

  const local = posture({ db: app.db, env: {} });
  assert.deepEqual(ids(local), ["approvals.single_decider", "egress.open", "hooks.unauthenticated", "secrets.unscoped", "users.single_admin"]);
  assert.equal(local.findings.find((f) => f.id === "hooks.unauthenticated")!.severity, "medium", "loopback-only: medium");
  assert.deepEqual(local.findings.find((f) => f.id === "egress.open")!.subjects, ["w-nested"], "http inside foreach counts");
  assert.equal(local.ok, true, "no critical/high on a loopback install");

  const wide = posture({ db: app.db, env: {}, ingressHost: "0.0.0.0" });
  assert.equal(wide.findings[0]!.severity, "high");
  assert.ok(ids(wide).includes("ingress.exposed_without_tls"));
  assert.equal(wide.findings.find((f) => f.id === "hooks.unauthenticated")!.severity, "high", "exposed: an open hook is high");
  assert.equal(wide.ok, false);

  const tls = posture({ db: app.db, env: { SANTO_TLS_CERT: "c.pem", SANTO_TLS_KEY: "k.pem", SANTO_EGRESS: "allowlist" }, ingressHost: "0.0.0.0" });
  assert.ok(!ids(tls).includes("ingress.exposed_without_tls"), "TLS configured");
  assert.ok(!ids(tls).includes("egress.open"), "SANTO_EGRESS=allowlist makes the allowlist mandatory, so nothing is open");
});

test("posture: hook secret age counts from the last rotation; long-lived and unused API tokens are listed", () => {
  const app = hardened();
  const now = Date.now() + (POSTURE_LIMITS.hookSecretMaxAgeDays + 1) * DAY;
  assert.deepEqual(ids(posture({ db: app.db, env: {}, now })), ["hooks.secret_old"]);
  const hid = (app.db.prepare("SELECT id FROM hooks").get() as { id: string }).id;
  app.audit.append("operator", "hook.secret_rotated", { hook: hid }, now - DAY);
  assert.deepEqual(ids(posture({ db: app.db, env: {}, now })), [], "a rotation resets the age");

  const t0 = Date.now();
  const ins = app.db.prepare("INSERT INTO tokens(id,user_id,kind,name,secret_sha256,scopes_json,created_at,expires_at,revoked_at,last_used_at) VALUES(?,?,?,?,?,?,?,?,?,?)");
  const uid = (app.db.prepare("SELECT id FROM users WHERE name='ana'").get() as { id: string }).id;
  ins.run("t_long", uid, "api", "ci", "x".repeat(64), "[\"read\"]", t0, t0 + 365 * DAY, null, t0);
  ins.run("t_idle", uid, "api", "old-bot", "y".repeat(64), "[\"read\"]", t0 - 40 * DAY, t0 + 20 * DAY, null, null);
  ins.run("t_gone", uid, "api", "revoked", "z".repeat(64), "[\"read\"]", t0 - 400 * DAY, t0 + 365 * DAY, t0 - DAY, null);
  ins.run("t_sess", uid, "session", "login", "w".repeat(64), "[\"read\"]", t0 - 40 * DAY, t0 + 365 * DAY, null, null);
  const p = posture({ db: app.db, env: {}, now: t0 });
  assert.deepEqual(ids(p), ["tokens.long_lived", "tokens.unused"]);
  assert.deepEqual(p.findings.find((f) => f.id === "tokens.long_lived")!.subjects, ["t_long"], "revoked tokens and sessions are not listed");
  assert.deepEqual(p.findings.find((f) => f.id === "tokens.unused")!.subjects, ["t_idle"]);
});

test("posture: a tampered audit row is critical; loose key-file permissions are high (POSIX)", () => {
  const app = hardened();
  app.db.prepare("UPDATE audit SET actor='someone-else' WHERE seq=(SELECT MIN(seq) FROM audit)").run();
  const p = posture({ db: app.db, env: {} });
  assert.equal(p.findings[0]!.id, "audit.chain_broken");
  assert.equal(p.findings[0]!.severity, "critical");
  assert.equal(p.ok, false);

  const dir = tmp();
  writeFileSync(join(dir, "master.key"), "k");
  chmodSync(join(dir, "master.key"), 0o644);
  const clean = hardened();
  assert.deepEqual(ids(posture({ db: clean.db, env: {}, dataDir: dir, platform: "linux" })), ["datadir.key_permissions"]);
  assert.ok(posture({ db: clean.db, env: {}, dataDir: dir, platform: "win32" }).skipped.some((s) => s.id === "datadir.permissions"), "Windows ACLs: skipped, and said so");
  if (process.platform !== "win32") {
    chmodSync(join(dir, "master.key"), 0o600);
    assert.deepEqual(ids(posture({ db: clean.db, env: {}, dataDir: dir })), []);
  }
});

test("posture: a loose key file inside a tenant data dir is reported with its tenant path (POSIX)", () => {
  const dir = tmp();
  mkdirSync(join(dir, "tenants", "acme"), { recursive: true });
  writeFileSync(join(dir, "tenants", "acme", "master.key"), "k");
  chmodSync(join(dir, "tenants", "acme", "master.key"), 0o644);
  const f = posture({ db: hardened().db, env: {}, dataDir: dir, platform: "linux" }).findings.find((x) => x.id === "datadir.key_permissions");
  assert.ok(f, "tenant key permissions are checked");
  assert.deepEqual(f.subjects!.map((s) => s.replaceAll("\\", "/")), ["tenants/acme/master.key"]);
});

test("posture CLI: exit 2 without an install, 1 when action is needed, JSON on request", () => {
  const node = [process.execPath, "--disable-warning=ExperimentalWarning", join(import.meta.dirname, "posture.ts")];
  const none = spawnSync(node[0]!, [...node.slice(1), tmp()], { encoding: "utf8" });
  assert.equal(none.status, 2, none.stderr);
  const dir = tmp();
  makeApp({ dataDir: dir }).db.close(); // a fresh install: no user yet -> users.none (high)
  const fresh = spawnSync(node[0]!, [...node.slice(1), dir, "--json"], { encoding: "utf8" });
  assert.equal(fresh.status, 1, fresh.stderr);
  const out = JSON.parse(fresh.stdout) as { ok: boolean; findings: { id: string }[] };
  assert.equal(out.ok, false);
  assert.ok(out.findings.some((f) => f.id === "users.none"));
});

test("posture: a master key older than a year is a low finding; rotation resets it; an env-supplied key is reported as not visible", async () => {
  const { utimesSync } = await import("node:fs");
  const d = tmp();
  const app = makeApp({ dataDir: d });
  const now = Date.now();
  const p0 = posture({ db: app.db, dataDir: d, env: {}, now });
  assert.ok(p0.checked.includes("master_key.age"));
  assert.equal(p0.findings.some((f) => f.id === "master_key.old"), false, "a fresh key is fine");
  const old = new Date(now - (POSTURE_LIMITS.masterKeyMaxAgeDays + 35) * DAY);
  utimesSync(join(d, "master.key"), old, old);
  const f = posture({ db: app.db, dataDir: d, env: {}, now }).findings.find((x) => x.id === "master_key.old");
  assert.equal(f?.severity, "low");
  assert.equal(f?.title, `The master key is ${POSTURE_LIMITS.masterKeyMaxAgeDays + 35} days old`);
  assert.match(f!.fix, /rotatekey\.ts/);
  const pe = posture({ db: app.db, dataDir: d, env: { SANTO_KEY: "x" }, now });
  assert.deepEqual(pe.skipped.filter((s) => s.id === "master_key.age").map((s) => s.why), ["the master key comes from SANTO_KEY; its age is not visible here"]);
});

test("posture: CELIA is inspected only once configured; a bad policy, wide allow, any-human confirm and a broken audit each get their finding", async () => {
  const { writeFileSync: wf2, readFileSync: rf2 } = await import("node:fs");
  const { FileAudit } = await import("./celia/audit.ts");
  const d = tmp();
  const app = makeApp({ dataDir: d });
  const run = () => posture({ db: app.db, dataDir: d, env: {}, now: Date.now() });
  assert.ok(run().skipped.some((s) => s.id === "celia"), "not configured: skipped, no finding");
  assert.equal(run().findings.some((f) => f.id.startsWith("celia.")), false);

  wf2(join(d, "celia_policy.json"), "{nope");
  assert.equal(run().findings.find((f) => f.id === "celia.policy_invalid")?.severity, "high");

  const good = { version: 1, id: "p", maxGrantTtlMs: 60000, rules: [{ id: "r1", effect: "confirm", actions: ["host.isolate"], resources: ["hosts/*"], approvers: ["lead"] }] };
  wf2(join(d, "celia_policy.json"), JSON.stringify(good));
  assert.equal(run().findings.some((f) => f.id.startsWith("celia.")), false, "a tight policy is clean");

  wf2(join(d, "celia_policy.json"), JSON.stringify({ ...good, rules: [{ id: "any", effect: "allow", actions: ["*"], resources: ["cases/*"] }, { id: "fam", effect: "allow", actions: ["case.*"], resources: ["*"] }, { id: "c", effect: "confirm", actions: ["a.b"], resources: ["x/*"] }] }));
  const f = run().findings;
  assert.deepEqual(f.find((x) => x.id === "celia.allow_wide")?.subjects, ["any", "fam"]);
  assert.deepEqual(f.find((x) => x.id === "celia.confirm_any_human")?.subjects, ["c"]);

  const a = new FileAudit(join(d, "celia_audit.jsonl"));
  a.append("x", "t", { n: 1 }); a.append("x", "t", { n: 2 });
  assert.equal(run().findings.some((x) => x.id === "celia.audit_broken"), false);
  assert.equal(run().findings.find((x) => x.id === "celia.no_anchor")?.severity, "low", "audit with entries and no anchor is hinted");
  wf2(join(d, "celia_anchor.json"), "{}");
  assert.equal(run().findings.some((x) => x.id === "celia.no_anchor"), false, "an anchor file silences the hint");
  wf2(join(d, "celia_audit.jsonl"), rf2(join(d, "celia_audit.jsonl"), "utf8").replace('"n":1', '"n":9'));
  const b = run().findings.find((x) => x.id === "celia.audit_broken");
  assert.equal(b?.severity, "critical");
  assert.match(b!.detail, /line 1/);
});

test("posture: a local model over plain HTTP on the network, and a hosted fallback behind a local model, each get a finding", () => {
  const d = tmp();
  const cfg = (name: string, host: string) => {
    const f = join(d, `${name}.json`);
    writeFileSync(f, JSON.stringify({ enabled: true, host, port: 1234, base_url: `http://${host}:1234/v1`, model: "m" }));
    return f;
  };
  const app = makeApp();
  const models = (env: Record<string, string>) => posture({ db: app.db, env }).findings.filter((f) => f.id.startsWith("models."));
  assert.deepEqual(models({}), [], "no model configured: nothing leaves");
  assert.deepEqual(models({ ANTHROPIC_API_KEY: "sk-test" }), [], "hosted alone is the operator's plain choice");
  assert.deepEqual(models({ SANTO_VERDE_CONFIG: cfg("verde", "127.0.0.1") }), [], "loopback HTTP never crosses a network");

  const lan = models({ SANTO_LABASE_CONFIG: cfg("labase", "192.168.1.50"), SANTO_LABASE_TOKEN: "tok-must-not-appear" });
  assert.deepEqual(lan.map((f) => [f.id, f.severity, f.subjects]), [["models.cleartext_network", "medium", ["LABASE"]]]);

  const both = models({ SANTO_VERDE_CONFIG: cfg("verde", "127.0.0.1"), ANTHROPIC_API_KEY: "sk-must-not-appear" });
  assert.deepEqual(both.map((f) => [f.id, f.severity, f.subjects]), [["models.hosted_fallback", "medium", ["VERDE"]]]);
  assert.doesNotMatch(JSON.stringify([lan, both]), /must-not-appear/, "no key or token reaches a finding");
});

test("posture: a stored secret written over plain http to another machine is found, in a nested step and in a poll source", () => {
  const app = hardened();
  const hook = app.createHook({ name: "x" });
  const header = { authorization: "Bearer {{ secrets.SLACK_TOKEN }}" };
  const save = (id: string, url: string, more: Record<string, unknown> = { headers: header }) => assert.deepEqual(app.saveWorkflow({ id, name: id, trigger: { hook: hook.id },
    egress: { allow: ["api.example.com", "127.0.0.1:9000"] }, separation_of_duties: true, steps: [{ id: "each", type: "foreach", items: "event.body.list", do: { id: "a", type: "http", method: "POST", url, ...more } }] }).errors, []);
  save("w-tls", "https://api.example.com/x");
  save("w-local", "http://127.0.0.1:9000/x");
  save("w-nosecret", "http://api.example.com/x", {});
  save("w-whole", "{{ secrets.CHAT_URL }}/x", {});
  const found = () => posture({ db: app.db, env: {} }).findings.filter((f) => f.id === "egress.secret_cleartext");
  assert.deepEqual(found(), [], "TLS, loopback, no secret, and an address posture cannot read");

  save("w-header", "http://api.example.com/x");
  save("w-query", "HTTP://api.example.com/x?key={{ urlencode(secrets.SLACK_TOKEN) }}", {});
  save("w-body", "http://{{ event.body.host }}/x", { body: { token: "{{ secrets.SLACK_TOKEN }}" } });
  const poll = app.sources.create({ name: "p", url: "http://api.example.com/alerts", interval_s: 60, headers: header, egress_allow: ["api.example.com"] });
  assert.deepEqual(poll.errors, []);
  assert.deepEqual(app.sources.create({ name: "q", url: "https://api.example.com/alerts", interval_s: 60, headers: header, egress_allow: ["api.example.com"] }).errors, []);
  assert.deepEqual(found().map((f) => [f.severity, [...f.subjects!].sort()]), [["high", ["w-body", "w-header", "w-query", poll.id!].sort()]]);

  app.db.prepare("UPDATE sources SET enabled=0").run();
  app.db.prepare("UPDATE workflows SET enabled=0").run();
  assert.deepEqual(found(), [], "what is off sends nothing");
});

test("posture: a pack with a credential pointed at plain http on another machine is found", () => {
  const app = hardened();
  const set = (id: string, config: Record<string, unknown>) => assert.deepEqual(app.configurePack(id, { config }).errors, [], id);
  const found = () => posture({ db: app.db, env: {} }).findings.filter((f) => f.id === "egress.secret_cleartext");
  set("abuseipdb", { base_url: "https://api.example.com" });
  set("greynoise", { base_url: "http://127.0.0.1:9000" });
  set("epss", { base_url: "http://api.example.com" });
  assert.deepEqual(found(), [], "TLS, loopback, and a pack that holds no credential");

  set("abuseipdb", { base_url: "http://api.example.com" });
  set("defender", { login_base: "http://login.example.com" });
  app.db.prepare("INSERT INTO pack_configs(pack_id,json,updated_at) VALUES(?,?,?)").run("not_on_disk", JSON.stringify({ config: { base_url: "HTTP://api.example.com" } }), 1);
  assert.deepEqual(found().map((f) => [f.severity, f.subjects]), [["high", ["pack:abuseipdb", "pack:defender", "pack:not_on_disk"]]]);
});
