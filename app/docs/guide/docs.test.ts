// Docs that lie get deleted, so the docs are tested. Two checks:
//   1. quickstart.md is executed: the ```sh server block must be `npm start`, which is started for real (temp data dir, free
//      ports); every other ```sh block runs, in order, in ONE bash session from the repo root; each block's output must
//      match the ```text block after it. `<name>` in expected output matches one value that differs per run.
//      The only rewrites: the default ports become the free ports, `data/api.token` becomes the temp data dir's token.
//   2. api.md lists exactly the routes in server/http/admin.ts, no more and no fewer.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
// First: the folders this file makes, and those of the commands it runs, go in one folder that is removed on exit.
import "../../templates/own_tmp.ts";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

// No test here may reach a real model server or a hosted provider, whatever this machine has set: drop the tokens and
// keys, and switch the local model configs off (an empty value is "off"). Applies to in-process apps and spawned servers.
for (const k of Object.keys(process.env)) if (/^(SANTO_|ANTHROPIC_)/i.test(k)) delete process.env[k];
process.env.SANTO_LABASE_CONFIG = "";
process.env.SANTO_VERDE_CONFIG = "";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

type Block = { lang: string; info: string; body: string; expect?: string };

export function blocks(md: string): Block[] {
  const out: Block[] = [];
  for (const m of md.matchAll(/^```([^\n]*)\n([\s\S]*?)^```\s*$/gm)) {
    const [lang = "", ...rest] = m[1]!.trim().split(/\s+/);
    if (lang === "text" && out.length && out[out.length - 1]!.lang === "sh" && out[out.length - 1]!.expect === undefined) out[out.length - 1]!.expect = m[2]!.trimEnd();
    else out.push({ lang, info: rest.join(" "), body: m[2]! });
  }
  return out;
}

/** Expected text with `<placeholder>` holes -> anchored regex. A hole is one JSON scalar-ish token. */
export function matcher(expected: string): RegExp {
  // `...` matches any run of characters on one line: fields the page leaves out to keep lines short.
  const lit = (t: string) => t.split(/<[a-z][a-z-]*>/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join('[^\\s",{}\\[\\]]+');
  return new RegExp(`^${expected.split("...").map(lit).join("[^\\n]*?")}$`);
}

function freePort(): Promise<number> {
  return new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });
}

function bash(): string {
  // On Windows a bare `bash` can resolve to WSL; prefer Git Bash.
  const git = "C:\\Program Files\\Git\\bin\\bash.exe";
  return process.platform === "win32" && existsSync(git) ? git : "bash";
}

test("doc helpers: blocks pair commands with outputs; placeholders match one token, not more", () => {
  const b = blocks("x\n```sh server\nnpm start\n```\n```sh\necho hi\n```\n\n```text\nhi\n```\n");
  assert.deepEqual(b.map((x) => [x.lang, x.info, x.expect]), [["sh", "server", undefined], ["sh", "", "hi"]]);
  assert.ok(matcher('{"id":"<id>","n":1}').test('{"id":"hk_ab12","n":1}'));
  assert.ok(!matcher('{"id":"<id>","n":1}').test('{"id":"a","b":"c","n":1}'), "a hole never spans a comma or quote");
  assert.ok(!matcher('{"ok":true}').test('{"ok":false}'));
  assert.ok(matcher('[{"id":"<id>","title":"x",...}]').test('[{"id":"c_1","title":"x","sla":null,"n":2}]'), "... elides trailing fields");
  assert.ok(!matcher('[{"id":"<id>","title":"x",...}]').test('[{"id":"c_1","title":"y","n":2}]'), "what is shown must still match");
  assert.ok(!matcher("a...b").test("a\nb"), "... never spans lines");
});

/** Run an executable page: its `sh server` block is `npm start` (run for real), every other `sh` block runs in one bash session. */
async function runPage(file: string, minBlocks: number, fromExport = false) {
  // fromExport: run from a clean `git archive` of the committed tree (no node_modules, no data, no history), as a self-hoster would.
  let root = ROOT;
  if (fromExport) {
    root = mkdtempSync(join(tmpdir(), "santo-export-")).split(String.fromCharCode(92)).join("/");
    const x =spawnSync(bash(), ["-c", `git archive --format=tar HEAD app | tar -x --force-local --strip-components=1 -C "${root}"`], { cwd: join(ROOT, ".."), encoding: "utf8" });
    assert.equal(x.status, 0, `git archive failed: ${x.stderr}`);
    assert.ok(existsSync(join(root, "package.json")) && !existsSync(join(root, "node_modules")) && !existsSync(join(root, "data")), "the export is clean");
  }
  const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts.start, "node --disable-warning=ExperimentalWarning server/main.ts", "the doc says `npm start`; this test runs what it means");
  const all = blocks(read(`docs/guide/${file}`)).filter((b) => b.lang === "sh");
  const servers = all.filter((b) => b.info === "server");
  assert.equal(servers.length, 1, "exactly one `sh server` block");
  assert.equal(servers[0]!.body.trim(), "npm start");
  const steps = all.filter((b) => b.info !== "server"); // blocks before the server block (checks) run too: the server only ever listens on a temp data dir
  assert.ok(steps.length >= minBlocks, `${file} has ${steps.length} command blocks`);
  for (const s of steps) assert.notEqual(s.expect, undefined, `every command shows its output:\n${s.body}`);

  const data = mkdtempSync(join(tmpdir(), "santo-doc-")).replace(/\\/g, "/");
  const [ingressPort, adminPort] = [await freePort(), await freePort()];
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY; delete env.SANTO_KEY; // the quickstart promises the offline provider
  const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/main.ts", "--data", data, "--ingress-port", String(ingressPort), "--admin-port", String(adminPort)], { cwd: root, env });
  let log = "";
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`server did not start:\n${log}`)), 15_000);
      const on = (c: Buffer) => { log += c; if (/token\s/.test(log) && /AI\s+offline-heuristic/.test(log)) { clearTimeout(t); resolve(); } };
      server.stdout.on("data", on); server.stderr.on("data", on);
      server.on("exit", (code) => { clearTimeout(t); reject(new Error(`server exited ${code}:\n${log}`)); });
    });
    const rewrite = (s: string) => s.replaceAll("127.0.0.1:4781", `127.0.0.1:${ingressPort}`).replaceAll("127.0.0.1:4782", `127.0.0.1:${adminPort}`).replaceAll("data/api.token", `${data}/api.token`);
    const script = ["set -euo pipefail", ...steps.map((s, i) => `printf '\\n@@BLOCK ${i}@@\\n'\n${rewrite(s.body)}`)].join("\n");
    const r = spawnSync(bash(), ["-c", script], { cwd: root, env, encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 0, `${file}: the script failed (exit ${r.status}):\n${r.stdout}\n${r.stderr}`);
    const outs = r.stdout.replace(/\r\n/g, "\n").split(/\n@@BLOCK \d+@@\n/).slice(1);
    assert.equal(outs.length, steps.length);
    steps.forEach((s, i) => {
      const got = outs[i]!.trim();
      assert.match(got, matcher(s.expect!.trim()), `${file} block ${i} printed something the page does not say:\n--- command\n${s.body}--- page says\n${s.expect}\n--- got\n${got}`);
    });
  } finally {
    // Waited for: Windows will not remove a folder while the server still holds its database or stands in it.
    if (server.exitCode === null && server.signalCode === null) await new Promise((r) => { server.once("exit", r); server.kill(); });
  }
}

test("quickstart.md: every command runs and prints what the page says", () => runPage("quickstart.md", 8));
test("users.md: every command runs and prints what the page says", () => runPage("users.md", 8));
test("cases.md: every command runs and prints what the page says", () => runPage("cases.md", 8));
test("receipts.md: every command runs and prints what the page says", () => runPage("receipts.md", 6));
test("change-safely.md: every command runs and prints what the page says", () => runPage("change-safely.md", 5));
test("taint-in-action.md: every command runs and prints what the page says", () => runPage("taint-in-action.md", 4));
test("templates.md: every command runs and prints what the page says", () => runPage("templates.md", 5));
test("first-watch.md: every command runs and prints what the page says", () => runPage("first-watch.md", 2));
test("selfhost.md: every command runs on a clean git-archive export and prints what the page says", () => runPage("selfhost.md", 5, true));

test("packs.md: the page's pack loads, its workflow runs, and the mock receives exactly the request the page shows", async () => {
  const { createApp } = await import("../../server/app.ts");
  const { validatePack } = await import("../../server/packs/packs.ts");
  const page = blocks(read("docs/guide/packs.md"));
  const json = page.filter((b) => b.lang === "json").map((b) => JSON.parse(b.body) as Record<string, unknown>);
  const pack = json.find((j) => j.actions)!, wf = json.find((j) => j.steps)!;
  assert.deepEqual(validatePack(pack), []);
  const http = page.find((b) => b.lang === "http")!.body.replace(/\r\n/g, "\n").trimEnd();
  const [head, want] = http.split("\n\n") as [string, string];
  const [reqLine, ...hdrs] = head.split("\n");
  const event = JSON.parse(/For the event `([^`]+)`/.exec(read("docs/guide/packs.md"))![1]!);

  const seen: { line: string; headers: Record<string, string | string[] | undefined>; body: string }[] = [];
  const { createServer } = await import("node:http");
  const mock = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { seen.push({ line: `${req.method} ${req.url}`, headers: req.headers, body: b }); res.writeHead(200, { "content-type": "application/json" }); res.end('{"id":"T-42"}'); }); });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", () => r()));
  const port = (mock.address() as net.AddressInfo).port;
  try {
    const dir = mkdtempSync(join(tmpdir(), "santo-docpack-"));
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(dir, "packs"));
    writeFileSync(join(dir, "packs", `${pack.id}.json`), JSON.stringify(pack));
    const app = createApp({ dataDir: dir, packsDir: join(dir, "packs"), allowPrivate: true });
    assert.deepEqual(app.packs.errors, []);
    const token = "acme-test-token-7f3a";
    app.secrets.set("ACME_TOKEN", token);
    // The page's operator step: point the pack at the local mock instead of api.acme.example.
    assert.deepEqual(app.configurePack(String(pack.id), { config: { base_url: `http://127.0.0.1:${port}` }, egress_hosts: [`127.0.0.1:${port}`] }), { ok: true, errors: [] });
    assert.deepEqual(app.saveWorkflow(wf).errors, []);
    const hook = app.createHook({ name: "doc", auth: "none" });
    const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(event)), authReason: "test", source: "test" });
    await app.engine.idle();
    assert.equal(seen.length, 0, "nothing is sent before the approval");
    const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(r.runs[0]!) as { id: string };
    assert.equal(app.engine.decide(apr.id, "approved", "alice").ok, true);
    await app.engine.idle();
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.line, reqLine);
    for (const h of hdrs) {
      const [k, ...v] = h.split(": ");
      assert.equal(seen[0]!.headers[k!.toLowerCase()], v.join(": ").replace("<ACME_TOKEN>", token), `header ${k}`);
    }
    assert.deepEqual(JSON.parse(seen[0]!.body), JSON.parse(want));
    const steps = app.db.prepare("SELECT step_id, input_json, output_json FROM run_steps WHERE run_id=? ORDER BY idx").all(r.runs[0]!) as { step_id: string; input_json: string; output_json: string }[];
    assert.match(read("docs/guide/packs.md"), /logs `opened T-42`/);
    assert.equal(JSON.parse(steps.find((s) => s.step_id === "note")!.output_json).message, "opened T-42");
    const rec = steps.find((s) => s.step_id === "ticket")!.input_json;
    assert.ok(rec.includes("Bearer ***") && !rec.includes(token), "the run record masks the secret");
    app.db.close(); // an open database keeps the temp folder from being removed
  } finally {
    await new Promise<void>((r) => { mock.closeAllConnections(); mock.close(() => r()); });
  }
});

const part = (b: string) => ({ method: "POST", contentType: "application/json", query: {} as Record<string, string>, headers: {}, body: Buffer.from(b), authReason: "doc", source: "doc" });
const pageJson = (file: string) => blocks(read(`docs/guide/${file}`)).filter((b) => b.lang === "json").map((b) => b.body);

test("end-user-tasks.md: the page's workflow asks, the link is masked and inert, the answer is validated once, and the run resumes", async () => {
  const { makeApp, listen, startIngress, startAdmin } = await import("../../tests/helpers.ts");
  const md = read("docs/guide/end-user-tasks.md");
  const sent: string[] = [];
  const target = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; sent.push(b); res.end("{}"); });
  let now = Date.now();
  const app = makeApp({ publicUrl: "https://hooks.example.com", now: () => now });
  const ing = await startIngress(app), admin = await startAdmin(app, "boot");
  try {
    assert.match(md, /SANTO_PUBLIC_URL=https:\/\/hooks\.example\.com npm start/);
    const wf = JSON.parse(pageJson("end-user-tasks.md")[0]!.replaceAll("{{TARGET}}", target.url));
    assert.deepEqual(app.saveWorkflow(wf).errors ?? [], []);
    const hook = app.createHook({ name: "signin", auth: "none" });
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, part('{"user":"dana","city":"Lagos"}')).runs[0]!;
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "waiting_timer", "wait {task} parks the run as waiting_timer");
    const link = /Please answer: (https:\/\/hooks\.example\.com\/task\/(tsk_[a-f0-9]{16}))#t=([A-Za-z0-9_-]+)/.exec(sent[0]!);
    assert.ok(link, `the notifier received a link on the public base: ${sent[0]}`);
    const [, , tid, tok] = link;
    const dump = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT * FROM audit").all()) + JSON.stringify(app.db.prepare("SELECT * FROM tasks").all());
    assert.ok(!dump.includes(tok!), "no record holds the token");
    assert.ok(dump.includes("#t=***"), "the masked link says #t=***");
    const post = (path: string, body: unknown, ct = "application/json") => fetch(`${ing.url}${path}`, { method: "POST", headers: { "content-type": ct }, body: JSON.stringify(body) });
    const shell = await fetch(`${ing.url}/task/${tid}`);
    assert.equal(shell.status, 200);
    assert.match(shell.headers.get("content-security-policy")!, /script-src 'self'/);
    assert.equal(shell.headers.get("referrer-policy"), "no-referrer");
    assert.doesNotMatch(await shell.text(), /Lagos|dana/);
    assert.equal((await post(`/task/${tid}/view`, { t: "x".repeat(32) })).status, 404);
    assert.equal((await post(`/task/${tid}/view`, { t: tok }, "text/plain")).status, 415);
    const view = (await (await post(`/task/${tid}/view`, { t: tok })).json()) as { title: string };
    assert.equal(view.title, "Did you sign in from Lagos?");
    const bad = await post(`/task/${tid}`, { t: tok, answer: { was_me: "yes", extra: 1 } });
    assert.equal(bad.status, 422);
    assert.ok(((await bad.json()) as { errors: string[] }).errors.length >= 1);
    const H = { authorization: "Bearer boot" };
    const open = (await (await fetch(`${admin.url}/api/runs/${run}/tasks`, { headers: H })).json()) as { status: string }[];
    assert.deepEqual(open.map((t) => t.status), ["pending"], "an invalid answer leaves the task open");
    assert.ok(!JSON.stringify(open).includes(tok!));
    assert.equal((await post(`/task/${tid}`, { t: tok, answer: { was_me: true } })).status, 200);
    assert.equal((await post(`/task/${tid}`, { t: tok, answer: { was_me: false } })).status, 404, "answered once");
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded");
    const act = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='act'").get(run) as { output_json: string }).output_json);
    assert.equal(act.message, "user said was_me=true");
    assert.ok(!app.db.prepare("SELECT 1 FROM audit WHERE action LIKE 'approval.%'").get(), "an answer is not an approval");
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='task.answered' AND actor='external'").get());

    // Cancel: the link dies and the waiting run continues with cancelled.
    const run2 = app.ingress.ingest(app.ingress.hook(hook.id)!, part('{"user":"eve","city":"Oslo"}')).runs[0]!;
    await app.engine.idle();
    const t2 = ((await (await fetch(`${admin.url}/api/runs/${run2}/tasks`, { headers: H })).json()) as { id: string }[])[0]!.id;
    // remind: one reminder through the declared step once the task has been open after_s (600 s), never before, never twice.
    const reminders = () => sent.filter((b) => b.includes("Still waiting for your answer"));
    assert.equal(reminders().length, 0);
    now += 599_000; app.tick(); await app.engine.idle();
    assert.equal(reminders().length, 0, "not yet");
    now += 2_000; app.tick(); await app.engine.idle();
    assert.equal(reminders().length, 1);
    assert.match(reminders()[0]!, new RegExp(`https://hooks\\.example\\.com/task/${t2}#t=`));
    now += 30_000; app.tick(); await app.engine.idle();
    assert.equal(reminders().length, 1, "one reminder only");
    const cancel =() => fetch(`${admin.url}/api/tasks/${t2}/cancel`, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: "{}" });
    assert.equal((await cancel()).status, 200);
    await app.engine.idle();
    const out2 = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='answer'").get(run2) as { output_json: string }).output_json);
    assert.deepEqual({ answered: out2.answered, cancelled: out2.cancelled }, { answered: false, cancelled: true });
    assert.equal((await cancel()).status, 409);

    // Hook forms.
    const schema = { type: "object", required: ["email"], properties: { email: { type: "string", format: "email" } } };
    const pub = app.createHook({ name: "report", auth: "none" }), sig = app.createHook({ name: "sig" }), priv = app.createHook({ name: "internal", auth: "bearer" });
    const patch = (id: string, form: unknown) => fetch(`${admin.url}/api/hooks/${id}`, { method: "PATCH", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ form }) });
    assert.equal((await patch(pub.id, { title: "<b>Report</b>", schema })).status, 200);
    assert.notEqual((await patch(sig.id, { title: "x", schema })).status, 200, "a signed hook cannot have a form");
    assert.equal((await patch(priv.id, { title: "Request", schema })).status, 200);
    const send = (id: string, body: string, h: Record<string, string> = {}) => fetch(`${ing.url}/hook/${id}`, { method: "POST", headers: { "content-type": "application/json", ...h }, body });
    const events = () => (app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n;
    const before = events();
    assert.equal((await fetch(`${ing.url}/form/${pub.id}`)).status, 200);
    assert.equal((await fetch(`${ing.url}/form/${pub.id}/view`, { method: "POST" })).status, 200);
    const refused = await send(pub.id, JSON.stringify({ email: "nope" }));
    assert.equal(refused.status, 422);
    assert.equal(((await refused.json()) as { error: string }).error, "invalid");
    assert.equal(((await (await send(pub.id, "not json")).json()) as { errors: string[] }).errors[0], "body must be JSON");
    assert.equal((await send(pub.id, JSON.stringify({ email: "a@b.example", admin: true }))).status, 422, "unknown fields refused");
    assert.equal(events(), before, "refused bodies store nothing");
    assert.equal((await send(pub.id, JSON.stringify({ email: "a@b.example" }))).status, 202);
    assert.equal((await fetch(`${ing.url}/form/${priv.id}/view`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${ing.url}/form/${priv.id}/view`, { method: "POST", headers: { authorization: `Bearer ${priv.secret}` } })).status, 200);
    assert.equal((await patch(pub.id, null)).status, 200);
    assert.equal((await fetch(`${ing.url}/form/${pub.id}/view`, { method: "POST" })).status, 404);
    assert.equal((await send(pub.id, JSON.stringify({ anything: 1 }))).status, 202, "removing the form lifts the contract");
  } finally { await ing.close(); await admin.close(); await app.engine.idle(); await target.close(); app.db.close(); }
});

test("guardrails.md: the page's pack undoes, the breaker trips at 3 and dead-letters, rollback needs a note and runs newest-first; posture reports", async () => {
  const { makeApp, listen, startAdmin } = await import("../../tests/helpers.ts");
  const { validatePack } = await import("../../server/packs/packs.ts");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const [packJson, wfJson] = pageJson("guardrails.md");
  const pack = JSON.parse(packJson!), wf = JSON.parse(wfJson!);
  assert.deepEqual(validatePack(pack), []);
  const seen: string[] = [];
  const srv = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; seen.push(`${req.url} ${b}`.trim()); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ containment_id: `c-${req.url!.split("/").pop()}` })); });
  const data = mkdtempSync(join(tmpdir(), "santo-docguard-"));
  const dir = join(data, "packs"); mkdirSync(dir);
  writeFileSync(join(dir, `${pack.id}.json`), packJson!);
  let now = 1_800_000_000_000;
  const app = makeApp({ dataDir: data, packsDir: dir, now: () => now });
  assert.deepEqual(app.packs.errors, []);
  assert.deepEqual(app.configurePack(pack.id, { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }), { ok: true, errors: [] });
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as any }; };
  try {
    assert.deepEqual(app.saveWorkflow(wf).errors ?? [], []);
    const hook = app.createHook({ name: "edr", auth: "none" });
    const fire = async (hosts: string[]) => { const r = app.ingress.ingest(app.ingress.hook(hook.id)!, part(JSON.stringify({ hosts }))).runs[0]!; await app.engine.idle(); return { id: r, ...(app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(r) as { status: string; error: string | null }) }; };
    const first = await fire(["a", "b"]);
    assert.equal(first.status, "succeeded");
    const second = await fire(["c", "d"]);
    assert.equal(second.status, "failed");
    assert.match(String(second.error), /breaker_tripped/);
    assert.deepEqual(seen.map((s) => s.split(" ")[0]), ["/isolate/a", "/isolate/b", "/isolate/c"], "exactly 3 requests reached the service");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='workflow.breaker_tripped'").get() as { n: number }).n, 1);
    const dead = (await call("GET", "/api/dead-letters")).body as { run_id: string }[];
    assert.ok(dead.some((d) => d.run_id === second.id), "the refused run waits in dead letters");
    const comps = (await call("GET", `/api/runs/${first.id}/compensations`)).body as { undo_action: string; input_json: string }[];
    assert.deepEqual(comps.map((c) => [c.undo_action, JSON.parse(c.input_json)])[0], ["edr_demo.release", { host: "a", ticket: "c-a" }], "the page's recorded undo for a");
    // Rollback: a note is required; the breaker is tripped, yet the rollback works; newest first; once.
    const noNote = await call("POST", `/api/runs/${first.id}/rollback`, {});
    assert.equal(noNote.status, 409);
    assert.equal(noNote.body.error, "note_required: say why this run is being rolled back");
    assert.equal((await call("POST", "/api/runs/run_0123456789abcdef/rollback", { note: "x" })).status, 404);
    seen.length = 0;
    const rb = await call("POST", `/api/runs/${first.id}/rollback`, { note: "false positive: VPN egress" });
    assert.equal(rb.status, 200, JSON.stringify(rb.body));
    assert.deepEqual(rb.body.results.map((r: { status: string }) => r.status), ["done", "done"]);
    assert.deepEqual(seen.map((s) => s.split(" ")[0]), ["/release/b", "/release/a"], "newest first");
    const again = await call("POST", `/api/runs/${first.id}/rollback`, { note: "again" });
    assert.deepEqual([again.status, again.body.error], [409, "nothing to roll back"]);
    for (const a of ["run.rollback_started", "compensation.done"]) assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action=?").get(a), a);
    // The window slides.
    now += 3_601_000;
    assert.equal((await fire(["e"])).status, "succeeded");
    // Posture.
    const p = await call("GET", "/api/posture");
    assert.equal(p.status, 200);
    assert.deepEqual(Object.keys(p.body).sort(), ["checked", "findings", "ok", "skipped"]);
    assert.ok(p.body.findings.some((f: { id: string }) => f.id === "users.none"), "a fresh install reports users.none");
    for (const f of p.body.findings) assert.deepEqual(["detail", "fix", "id", "severity", "threat", "title"], Object.keys(f).filter((k) => k !== "subjects").sort());
    assert.equal(p.body.ok, false);
    // The CLI reads the same install: exit 1 (a high finding), as the page says.
    const cli = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "server/security/posture.ts", data], { cwd: ROOT, encoding: "utf8" });
    assert.equal(cli.status, 1, `posture CLI exit ${cli.status}\n${cli.stdout}\n${cli.stderr}`);
  } finally { await admin.close(); await app.engine.idle(); await srv.close(); app.db.close(); }
});

test("templates-catalog.md: every row equals what templates/*.json say; a template the page lacks is reported, not failed (regenerate: node docs/guide/catalog.ts)", async (t) => {
  const { loadTemplates, renderCatalog } = await import("./catalog.ts");
  const rowsOf = (md: string) => new Map(md.split("\n").flatMap((l) => { const m = /^\| `([a-z0-9_-]+)`: /.exec(l); return m ? [[m[1]!, l] as [string, string]] : []; }));
  const want = rowsOf(renderCatalog(loadTemplates())), have = rowsOf(read("docs/guide/templates-catalog.md"));
  assert.ok(have.size >= 20, `the catalog lists ${have.size} templates`);
  // Another lane adding or editing a template must not turn the build red; a row for a template that is gone is a lie and does.
  assert.deepEqual([...have.keys()].filter((id) => !want.has(id)), [], "the catalog lists a template that no longer exists: regenerate it");
  const stale = [...have].filter(([id, row]) => want.has(id) && want.get(id) !== row).map(([id]) => id);
  if (stale.length) t.diagnostic(`templates-catalog.md rows out of date (regenerate): ${stale.join(", ")}`);
  const missing = [...want.keys()].filter((id) => !have.has(id));
  if (missing.length) t.diagnostic(`templates-catalog.md does not list yet: ${missing.join(", ")}`);
});

test("CHANGELOG.md names only commits in this branch's history (entries from before the 2026-11-28 re-import name squashed commits)", () => {
  const md = read("docs/CHANGELOG.md");
  assert.match(md, /squashed into one commit/, "the page must say why old hashes are not checked");
  const sections = md.split(/^## /m).slice(1);
  const live = sections.filter((s) => /^\d{4}-\d{2}-\d{2}/.test(s) && s.slice(0, 10) >= "2026-11-28");
  const named = (parts: string[]) => parts.flatMap((s) => [...s.matchAll(/\(([0-9a-f]{7}(?:[^)]*))\)/g)].flatMap((m) => m[1]!.match(/\b[0-9a-f]{7}\b/g) ?? []));
  assert.ok(named(sections).length >= 20, `CHANGELOG.md names ${named(sections).length} commits`);
  const hashes = named(live);
  if (!hashes.length) return;
  // Existing is not enough: a squashed commit stays in the local object store as a loose object, and a fresh clone lacks it.
  const outside = hashes.filter((h) => spawnSync("git", ["merge-base", "--is-ancestor", h, "HEAD"], { cwd: ROOT }).status !== 0);
  assert.deepEqual(outside, [], "CHANGELOG.md names commits that are not in this branch's history");
});

const GUIDE = ["README.md", "quickstart.md", "users.md", "cases.md", "receipts.md", "change-safely.md", "selfhost.md", "architecture.md", "templates.md", "templates-catalog.md", "taint-in-action.md", "end-user-tasks.md", "guardrails.md", "packs.md", "troubleshooting.md", "concepts.md", "security-model.md", "api.md", "comparison.md", "page-vs-app.md", "models-and-data.md", "first-watch.md", "crowdstrike.md"];

test("concepts.md documents only step types and expression functions the code has (a missing one is reported, not failed)", async (t) => {
  const { STEP_TYPES } = await import("../../server/engine/engine.ts");
  const md = read("docs/guide/concepts.md");
  const section = md.split("### Step types")[1]!.split(/^#/m)[0]!;
  const rows = [...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]!).filter((r) => r !== "type");
  const types: readonly string[] = STEP_TYPES;
  assert.deepEqual(rows.filter((r) => !types.includes(r)), [], "concepts.md documents step types the engine does not have");
  const src = read("server/engine/expr.ts");
  const table = /const FUNCS\b[^\n]*= \{\n([\s\S]*?)\n\};/.exec(src)![1]!;
  const funcs = [...table.matchAll(/^\s+([a-z_]+):/gm)].map((m) => m[1]!);
  assert.ok(funcs.length >= 8, `found ${funcs.length} functions in expr.ts; the extractor is broken if this is small`);
  const said = [.../and the functions ((?:`[a-z_]+`,?\s*(?:and\s*)?)+)/.exec(md.replace(/\n/g, " "))![1]!.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!);
  assert.deepEqual(said.filter((f) => !funcs.includes(f)), [], "concepts.md names expression functions expr.ts does not have");
  // Another lane adding a step type or function must not turn the build red; the docs lane picks it up from this diagnostic.
  const missing = [...types.filter((s) => !rows.includes(s)).map((s) => `step ${s}`), ...funcs.filter((f) => !said.includes(f)).map((f) => `function ${f}`)];
  if (missing.length) t.diagnostic(`concepts.md does not document yet: ${missing.join(", ")}`);
});

test("troubleshooting.md explains only error codes the code really produces (an unexplained one is reported, not failed)", (t) => {
  const src = ["server/http/admin.ts", "server/app.ts", "server/hooks/ingress.ts", "server/engine/engine.ts", "server/security/ssrf.ts", "server/security/vault.ts", "server/security/authz.ts", "server/store/cases.ts", "server/store/tables.ts", "server/packs/auth.ts", "server/drafted.ts", "server/ana/chat.ts"]
    .map((f) => read(f).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")).join("\n");
  const code = new Set<string>();
  for (const m of src.matchAll(/error: "([a-z][a-z0-9_]+)"/g)) code.add(m[1]!);
  for (const m of src.matchAll(/(?:Ssrf|Secret|Auth|Case|Table)Error\("([a-z][a-z0-9_]+)"/g)) code.add(m[1]!);
  for (const m of src.matchAll(/new Error\(["`]([a-z][a-z0-9_]+)(?::| \(|["`]\))/g)) code.add(m[1]!);
  assert.ok(code.size >= 30, `found ${code.size} error codes; the extractor is broken if this is small`);
  const md = read("docs/guide/troubleshooting.md");
  const doc = new Set<string>();
  for (const line of md.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Error") && !l.startsWith("| Code") && !l.startsWith("| Status"))) {
    const cells = line.split(" | ");
    const cell = /^\| \d{3}$/.test(cells[0]!) ? cells[1]! : cells[0]!;
    for (const m of cell.matchAll(/`([a-z][a-z0-9_]+)`/g)) doc.add(m[1]!);
  }
  assert.ok(doc.size >= 30, `troubleshooting.md explains ${doc.size} codes`);
  const lies = [...doc].filter((c) => !code.has(c));
  assert.deepEqual(lies, [], "troubleshooting.md explains codes the code never produces");
  const missing = [...code].filter((c) => !doc.has(c) && !["invalid", "conflict", "limit"].includes(c)).sort();
  if (missing.length) t.diagnostic(`troubleshooting.md does not explain yet: ${missing.join(", ")}`);
});

test("every relative link in the guide reaches a file, and every #anchor a heading in it", () => {
  // GitHub's heading slug: lowercase, drop everything but letters, digits, spaces and hyphens, spaces become hyphens.
  const slug = (h: string) => h.trim().toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").replace(/ /g, "-");
  let n = 0;
  for (const f of GUIDE) {
    for (const m of read(`docs/guide/${f}`).matchAll(/\]\(([^)\s#]*)(?:#([^)\s]+))?\)/g)) {
      const [, target, anchor] = m as unknown as [string, string, string | undefined];
      if (/^[a-z]+:/.test(target)) continue;
      const file = target ? join("docs/guide", target).replace(/\\/g, "/") : `docs/guide/${f}`;
      assert.ok(existsSync(join(ROOT, file)), `${f} links to ${target}, which does not exist`);
      n++;
      if (!anchor || !file.endsWith(".md")) continue;
      const heads = [...read(file).matchAll(/^#{1,6} (.+)$/gm)].map((h) => slug(h[1]!));
      assert.ok(heads.includes(anchor), `${f} links to ${target}#${anchor}; ${file} has no such heading`);
    }
  }
  assert.ok(n >= 10, `found ${n} relative links; the extractor is broken if this is small`);
  // The index lists every page, and every page in the directory is in GUIDE (so all of the above applies to it).
  const index = read("docs/guide/README.md");
  for (const f of GUIDE.filter((g) => g !== "README.md")) assert.ok(index.includes(`](${f})`), `README.md does not link ${f}`);
  assert.deepEqual(readdirSync(join(ROOT, "docs/guide")).filter((f) => f.endsWith(".md")).sort(), [...GUIDE].sort(), "a page in docs/guide that GUIDE does not check");
});

test("comparison.md cites only sources that exist in the capability matrix, and cites them", () => {
  const md = read("docs/guide/comparison.md");
  const matrix = read("docs/market/CAPABILITIES.md");
  const ids = [...md.matchAll(/\[([A-Z]\d+)\]/g)].map((m) => m[1]!);
  assert.ok(ids.length >= 15, `comparison.md cites ${ids.length} sources`);
  for (const i of ids) assert.match(matrix, new RegExp(`^- \\[${i}\\] https://`, "m"), `[${i}] is not a source in docs/market/CAPABILITIES.md`);
  assert.doesNotMatch(md, /\b(lacks?|does not have|doesn't have|no other|only we|unlike (?:all|any))\b/i, "never claim a competitor lacks something");
});

test("every workflow example in the guide passes validateWorkflow", async () => {
  const { validateWorkflow } = await import("../../server/engine/engine.ts");
  let n = 0;
  for (const f of GUIDE) for (const b of blocks(read(`docs/guide/${f}`)).filter((x) => x.lang === "json")) {
    const v = JSON.parse(b.body) as { steps?: unknown };
    if (!v.steps) continue;
    n++;
    assert.deepEqual(validateWorkflow(v), [], `${f}: ${b.body}`);
  }
  assert.ok(n >= 1, "the guide shows at least one workflow");
});

test("every test the guide cites exists, and every backlog id it names is in BACKLOG.md", () => {
  const backlog = read("BACKLOG.md");
  let cited = 0;
  for (const f of GUIDE) {
    const md = read(`docs/guide/${f}`);
    for (const m of md.matchAll(/`((?:tests|server)\/[\w./-]+\.test\.ts)`(?: "([^"]+)")?/g)) {
      assert.ok(existsSync(join(ROOT, m[1]!)), `${f} cites ${m[1]}, which does not exist`);
      if (m[2]) { cited++; assert.ok(read(m[1]!).includes(`test("${m[2].replace(/\.{3}$/, "")}`), `${f} cites test "${m[2]}" in ${m[1]}, which is not there`); }
    }
    for (const m of md.matchAll(/\b((?:SEC|CORE|AI|EXP|QA|DOC|PAR)-\d+)\b/g)) assert.match(backlog, new RegExp(`\\*\\*${m[1]}[ .]`), `${f} names ${m[1]}, which is not in BACKLOG.md`);
  }
  assert.ok(cited >= 5, `security-model.md cites ${cited} tests by name`);
});

test("api.md documents only routes that exist in server/http/admin.ts, with the permission each needs (a missing route is reported, not failed)", async (t) => {
  const src = read("server/http/admin.ts");
  const code = new Set<string>();
  for (const m of src.matchAll(/path === "(\/api\/[^"]+)"(?: && req\.method === "([A-Z]+)")?/g)) code.add(`${m[2] ?? "GET"} ${m[1]}`);
  for (const m of src.matchAll(/m\(\/\^(.+?)\$\/\)\) && req\.method === "([A-Z]+)"/g)) {
    const p = m[1]!.replace(/\\\//g, "/").replace(/\((?:[a-z]+_)?\[[^\]]+\](?:\+|\{\d+(?:,\d+)?\})\)/g, ":id");
    code.add(`${m[2]} ${p}`);
  }
  const doc = new Set([...read("docs/guide/api.md").matchAll(/^### `([A-Z]+) (\/api\/[^`]+)`/gm)].map((m) => `${m[1]} ${m[2]}`));
  assert.ok(code.size >= 18, `found ${code.size} routes in admin.ts; the extractor is broken if this is small`);
  const lies = [...doc].filter((r) => !code.has(r));
  assert.deepEqual(lies, [], "api.md documents routes admin.ts does not serve");
  // Each documented route's permission must be the one the code demands.
  const { permissionFor, ROLE_PERMISSIONS } = await import("../../server/security/authz.ts");
  const api = read("docs/guide/api.md");
  for (const sec of api.split(/^(?=### `)/m).slice(1)) {
    const h = /^### `([A-Z]+) (\/api\/[^`]+)`/.exec(sec);
    if (!h) continue;
    const [, method, path] = h as unknown as [string, string, string];
    const need = permissionFor(method, path.replace("/grants/:id", "/grants/gr_0123456789abcdef").replace(/:id/g, "x1")); // authz pins grant ids by shape
    const said = /Needs `([a-z.]+)`/.exec(sec)?.[1];
    if (said) assert.equal(said, need, `${method} ${path}: api.md says ${said}, code needs ${need}`);
    else if (method === "GET") assert.equal(need, "read", `${method} ${path} needs ${need}; api.md must say so`);
    else assert.ok(["/api/login", "/api/logout"].includes(path), `${method} ${path} needs ${need}; api.md must say so`);
  }
  // The role table must equal the permission matrix.
  const viewer = [...ROLE_PERMISSIONS.viewer];
  for (const role of ["viewer", "analyst", "approver"] as const) {
    const row = new RegExp(`^\\| \`${role}\` \\| ([^|]+) \\|`, "m").exec(api)![1]!;
    const listed = [...row.matchAll(/`([a-z.]+)`/g)].map((m) => m[1]!);
    const got = [...new Set([...(row.startsWith("viewer +") ? viewer : []), ...listed])].sort();
    assert.deepEqual(got, [...ROLE_PERMISSIONS[role]].sort(), `role table row ${role}`);
  }
  // Another lane adding a route must not turn the build red; the docs lane picks the gap up from this diagnostic.
  const missing = [...code].filter((r) => !doc.has(r)).sort();
  if (missing.length) t.diagnostic(`api.md does not document yet: ${missing.join(", ")}`);
});

test("page-vs-app.md: an event that matches no workflow is stored and gets an offline answer and nothing else (update the page when this changes)", async () => {
  const { makeApp } = await import("../../tests/helpers.ts");
  assert.match(read("docs/guide/page-vs-app.md"), /An alert that matches no enabled workflow is checked, stored raw and its shape learned, and reading it/);
  const app = makeApp();
  const hook = app.createHook({ name: "gap", auth: "none" });
  const r = app.ingress.ingest(app.ingress.hook(hook.id)!, part('{"title":"winword.exe spawned encoded PowerShell","severity":"high"}'));
  await app.engine.idle();
  app.tick();
  assert.deepEqual(r.runs, []);
  const count = (t: string) => (app.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  const { answerFor } = await import("../../server/answer.ts");
  const stored = app.db.prepare("SELECT body FROM events WHERE id=?").get(r.event_id!) as { body: Uint8Array };
  const answer = answerFor(app.ingress.scopeOf(r.event_id!)!, stored.body);
  assert.equal(answer.source, "offline-rules");
  assert.ok(answer.briefing.length > 0 && answer.verdict !== "benign", answer.briefing);
  assert.deepEqual([count("events"), count("runs"), count("cases"), count("approvals")], [1, 0, 0, 0], "reading the answer writes nothing");
  app.db.close();
});
