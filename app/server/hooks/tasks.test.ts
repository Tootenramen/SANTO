// PAR-9 end-user tasks: ask -> notify (the link) -> wait {task} -> act on the answer. The link is a capability in the URL
// fragment, masked in every record; the public page is a data-free shell under a strict CSP; answers are validated, once,
// throttled on failure, and never count as an approval; an unanswered task wakes the run at its expiry.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen, startIngress } from "../../tests/helpers.ts";
import { maskTaskLinks } from "../store/tasks.ts";

const form = { type: "object", required: ["was_me"], properties: { was_me: { type: "boolean", title: "Was this you?" }, where: { type: "string", maxLength: 80 }, how: { type: "string", enum: ["laptop", "phone"] } } };
const part = (b: string) => ({ method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(b), authReason: "t", source: "t" });

test("ask + wait {task}: link delivered and masked, page is inert, answer validated once and resumes the run", async () => {
  const sent: { path: string; body: any }[] = [];
  const target = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; sent.push({ path: req.url!, body: JSON.parse(b || "{}") }); res.end("{}"); });
  const app = makeApp({ publicUrl: "https://hooks.example.com/" });
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "signin", auth: "none" });
    const saved = app.saveWorkflow({ id: "verify-user", name: "verify", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Did you sign in from {{ event.body.city }}?", message: "<img src=x onerror=alert(1)> We saw a sign-in for {{ event.body.user }}.", form, ttl_s: 3600 },
      { id: "notify", type: "http", method: "POST", url: `${target.url}/notify`, body: { text: "Please answer: {{ steps.ask.output.url }}" } },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" },
      { id: "act", type: "http", method: "POST", url: `${target.url}/act`, when: "steps.answer.output.answered", body: { was_me: "{{ steps.answer.output.answer.was_me }}" } },
    ] });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, part('{"user":"dana","city":"Lagos"}')).runs[0]!;
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "waiting_timer");
    const text = sent[0]!.body.text as string;
    const m = /https:\/\/hooks\.example\.com\/task\/(tsk_[a-f0-9]{16})#t=([A-Za-z0-9_-]+)/.exec(text);
    assert.ok(m, text);
    const [, tid, tok] = m;
    // The token is never at rest in a readable record: step records and audit are masked; only its sha256 is stored.
    const dump = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT * FROM audit").all()) + JSON.stringify(app.db.prepare("SELECT * FROM tasks").all());
    assert.ok(!dump.includes(tok!), "token leaked into a record");
    assert.match(dump, /#t=(\*\*\*|\[masked\])/, "the link stays recognizable, its token does not");

    // Public page: a shell with no data, strict CSP; the question is fetched with the token, as JSON, rendered by textContent.
    const page = await fetch(`${ing.url}/task/${tid}`);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy")!, /script-src 'self'/);
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    assert.doesNotMatch(html, /Lagos|dana|onerror/);
    const js = await (await fetch(`${ing.url}/task/app.js`)).text();
    assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|document\.write|eval\(/);
    const post = (path: string, body: unknown, ct = "application/json") => fetch(`${ing.url}${path}`, { method: "POST", headers: { "content-type": ct }, body: JSON.stringify(body) });
    assert.equal((await post(`/task/${tid}/view`, { t: "x".repeat(32) })).status, 404, "wrong token: nothing revealed");
    assert.equal((await post(`/task/${tid}/view`, { t: tok }, "text/plain")).status, 415, "JSON only (no cross-site simple form posts)");
    const view = (await (await post(`/task/${tid}/view`, { t: tok })).json()) as { title: string; message: string; form: unknown };
    assert.equal(view.title, "Did you sign in from Lagos?");
    assert.deepEqual(view.form, form);

    // Answers: closed schema, then once.
    const bad = await post(`/task/${tid}`, { t: tok, answer: { was_me: "yes", extra: 1 } });
    assert.equal(bad.status, 422);
    assert.ok(((await bad.json()) as { errors: string[] }).errors.length >= 1);
    assert.equal((await post(`/task/${tid}`, { t: tok, answer: { was_me: true, how: "phone" } })).status, 200);
    assert.equal((await post(`/task/${tid}`, { t: tok, answer: { was_me: false } })).status, 404, "answered once");
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded");
    assert.deepEqual(sent.find((s) => s.path === "/act")?.body, { was_me: true });
    assert.ok(!app.db.prepare("SELECT 1 FROM audit WHERE action LIKE 'approval.%'").get(), "an end-user answer is not an approval");
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='task.answered' AND actor='external'").get());
    assert.equal(app.audit.verify().ok, true);
  } finally { await ing.close(); await target.close(); }
});

test("wait {task}: no answer before expiry wakes the run with answered:false; failed token checks are throttled", async () => {
  let now = 1_800_000_000_000;
  const app = makeApp({ now: () => now });
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Approve your own access?", form, ttl_s: 600 },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, part("{}")).runs[0]!;
    await app.engine.idle();
    const tid = (app.db.prepare("SELECT id FROM tasks WHERE run_id=?").get(run) as { id: string }).id;
    let last = 0;
    for (let i = 0; i < 40; i++) { last = (await fetch(`${ing.url}/task/${tid}/view`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: `guess-${i}-xxxxxxxxxxxx` }) })).status; if (last === 429) break; }
    assert.equal(last, 429, "token guessing is cut off per address");
    now += 601_000;
    app.tick();
    await app.engine.idle();
    const r = app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string };
    const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='answer'").get(run) as { output_json: string }).output_json);
    assert.deepEqual({ s: r.status, out }, { s: "succeeded", out: { answered: false, expired: true } });
  } finally { await ing.close(); }
});

test("ask validation and masking: form must be an object schema; wait takes seconds OR task; links masked in every encoding", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const bad = app.saveWorkflow({ id: "x", name: "x", trigger: { hook: hook.id }, steps: [
    { id: "a", type: "ask", title: "t", form: { type: "string" } },
    { id: "b", type: "wait", task: "{{ steps.a.output.task_id }}", seconds: 5 },
  ] }) as { ok: boolean; errors?: string[] };
  assert.equal(bad.ok, false);
  assert.ok(bad.errors!.some((e) => /form must be an object schema/.test(e)) && bad.errors!.some((e) => /seconds OR task/.test(e)), JSON.stringify(bad.errors));
  const t = "AbCdEfGhIjKlMnOpQrStUvWx0123";
  for (const s of [`/task/tsk_0123456789abcdef#t=${t}`, `/task/tsk_0123456789abcdef%23t%3D${t}`, `/task/tsk_0123456789abcdef\\u0023t=${t}`]) assert.ok(!maskTaskLinks(s).includes(t), s);
});

test("hook forms: public and bearer-keyed pages; the form is the hook's input contract (refused bodies store nothing)", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const schema = { type: "object", required: ["email", "reason"], properties: { email: { type: "string", format: "email" }, reason: { type: "string", enum: ["phish", "spam", "other"] }, notes: { type: "string", maxLength: 2000 } } };
    const pub = app.createHook({ name: "report", auth: "none" });
    const hmac = app.createHook({ name: "sig" });
    assert.throws(() => app.setHookForm(hmac.id, { title: "x", schema }, "t"), /auth none .*or bearer/);
    assert.throws(() => app.setHookForm(pub.id, { title: "x", schema: { type: "object", properties: { a: { pattern: ".*" } } } }, "t"), /unsupported keyword/);
    assert.deepEqual(app.setHookForm(pub.id, { title: "Report a suspicious email", description: "<b>We read every report.</b>", schema }, "t"), { ok: true, page: `/form/${pub.id}` });
    const page = await fetch(`${ing.url}/form/${pub.id}`);
    assert.equal(page.status, 200);
    assert.doesNotMatch(await page.text(), /suspicious/, "the shell carries no data");
    const view = (await (await fetch(`${ing.url}/form/${pub.id}/view`, { method: "POST" })).json()) as { title: string; form: unknown };
    assert.deepEqual({ t: view.title, f: view.form }, { t: "Report a suspicious email", f: schema });
    const events = () => (app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n;
    const send = (hid: string, body: string, h: Record<string, string> = {}) => fetch(`${ing.url}/hook/${hid}`, { method: "POST", headers: { "content-type": "application/json", ...h }, body });
    const bad = await send(pub.id, JSON.stringify({ email: "nope", reason: "phish", admin: true }));
    assert.equal(bad.status, 422);
    assert.equal((await send(pub.id, "not json")).status, 422);
    assert.equal(events(), 0, "refused bodies store nothing");
    assert.equal((await send(pub.id, JSON.stringify({ email: "a@b.example", reason: "phish" }))).status, 202);
    assert.equal(events(), 1);
    // Bearer: the page needs the key (from the #k= fragment, sent as Authorization); without it, nothing is revealed.
    const priv = app.createHook({ name: "internal", auth: "bearer" });
    app.setHookForm(priv.id, { title: "Request access", schema: { type: "object", properties: { system: { type: "string" } } } }, "t");
    assert.equal((await fetch(`${ing.url}/form/${priv.id}/view`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${ing.url}/form/${priv.id}/view`, { method: "POST", headers: { authorization: `Bearer ${priv.secret}` } })).status, 200);
    assert.equal((await send(priv.id, JSON.stringify({ system: "erp" }), { authorization: `Bearer ${priv.secret}` })).status, 202);
    assert.equal((await fetch(`${ing.url}/form/hk_0000000000000000/view`, { method: "POST" })).status, 404);
    app.setHookForm(pub.id, null, "t");
    assert.equal((await fetch(`${ing.url}/form/${pub.id}/view`, { method: "POST" })).status, 404, "form removed: page shows nothing");
    assert.equal((await send(pub.id, JSON.stringify({ anything: 1 }))).status, 202, "and the contract is lifted");
  } finally { await ing.close(); }
});

test("task tokens are masked by VALUE (percent/form-encoded SMS body) and ask {taint:true} makes the answer need an approval", async () => {
  const target = await listen(async (req, res) => { for await (const _ of req) { /* drain */ } res.end("{}"); });
  const app = makeApp({ publicUrl: "https://hooks.example.com" });
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "sms", name: "sms", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Was this you?", form: { type: "object", properties: { note: { type: "string", maxLength: 100 } } }, taint: true },
      { id: "notify", type: "http", method: "POST", url: `${target.url}/sms`, headers: { "content-type": "application/x-www-form-urlencoded" }, body: "To=%2B15550100&Body={{ urlencode(steps.ask.output.url) }}" },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" },
      { id: "act", type: "http", method: "POST", url: `${target.url}/act`, body: { note: "{{ steps.answer.output.answer.note }}" } },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, part("{}")).runs[0]!;
    await app.engine.idle();
    const tid = (app.db.prepare("SELECT id FROM tasks WHERE run_id=?").get(run) as { id: string }).id;
        const tok = app.engine.capabilities(run)[0]!;
    const notify = (app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='notify'").get(run) as { input_json: string }).input_json;
    assert.match(notify, /%2Ftask%2Ftsk_/, "precondition: the link was recorded percent-encoded");
    assert.ok(!notify.includes(tok), "token masked by value in the encoded record");
    const r = await fetch(`${ing.url}/task/${tid}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: tok, answer: { note: "https://evil.example" } }) });
    assert.equal(r.status, 200);
    await app.engine.idle();
    const done = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string };
    assert.equal(done.status, "failed");
    assert.match(done.error, /tainted_input_requires_approval/, "an opted-in answer cannot act without a console approval");
  } finally { await ing.close(); await target.close(); }
});

test("external input is closed at the top level even if the author's schema says additionalProperties: true", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "f", auth: "none" });
    app.setHookForm(hook.id, { title: "t", schema: { type: "object", additionalProperties: true, properties: { a: { type: "string" } } } }, "t");
    const r = await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ a: "x", injected: 1 }) });
    assert.equal(r.status, 422);
  } finally { await ing.close(); }
});

test("operators list a run's tasks (no tokens) and cancel an open one: the link dies, the waiting run continues with cancelled", async () => {
  const app = makeApp();
  const { startAdmin } = await import("../../tests/helpers.ts");
  const admin = await startAdmin(app, "boot");
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Q", form },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, part("{}")).runs[0]!;
    await app.engine.idle();
    const H = { authorization: "Bearer boot", "content-type": "application/json" };
    const list = (await (await fetch(`${admin.url}/api/runs/${run}/tasks`, { headers: H })).json()) as { id: string; status: string }[];
    assert.equal(list.length, 1);
    assert.equal(list[0]!.status, "pending");
    assert.doesNotMatch(JSON.stringify(list), /token|sha256/);
    const tok = app.engine.capabilities(run)[0];
    assert.equal((await fetch(`${admin.url}/api/tasks/${list[0]!.id}/cancel`, { method: "POST", headers: H, body: "{}" })).status, 200);
    assert.equal((await fetch(`${admin.url}/api/tasks/${list[0]!.id}/cancel`, { method: "POST", headers: H, body: "{}" })).status, 409, "only open tasks");
    await app.engine.idle();
    const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='answer'").get(run) as { output_json: string }).output_json);
    assert.deepEqual(out, { answered: false, cancelled: true });
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded");
    const view = await fetch(`${ing.url}/task/${list[0]!.id}/view`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: tok }) });
    assert.equal(view.status, 404, "a cancelled link reveals nothing");
  } finally { await admin.close(); await ing.close(); }
});

test("ask {remind}: one reminder through the declared step after after_s if still open; never twice; not after an answer", async () => {
  const got: string[] = [];
  const target = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; got.push(`${req.url} ${b}`); res.end("{}"); });
  let now = 1_800_000_000_000;
  const app = makeApp({ now: () => now, publicUrl: "https://hooks.example.com" });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Was this you?", form: { type: "object", properties: { ok: { type: "boolean" } } }, ttl_s: 3600,
        remind: { after_s: 600, step: { type: "http", method: "POST", url: `${target.url}/remind`, body: { text: "Reminder: {{ steps.ask.output.url }}" } } } },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" },
    ] }).ok, true);
    const fire = async () => { const r = app.ingress.ingest(app.ingress.hook(hook.id)!, part("{}")).runs[0]!; await app.engine.idle(); return r; };
    const r1 = await fire();
    const r2 = await fire();
    // answer r2's task before the reminder is due: it must not be reminded
    const t2 = (app.db.prepare("SELECT id FROM tasks WHERE run_id=?").get(r2) as { id: string }).id;
    const tok2 = app.engine.capabilities(r2)[0];
    assert.equal(app.engine.answerTask(t2, tok2, { ok: true }).ok, true);
    now += 599_000; app.tick(); await app.engine.idle();
    assert.equal(got.length, 0, "not before after_s");
    now += 2_000; app.tick(); await app.engine.idle();
    app.tick(); await app.engine.idle();
    assert.equal(got.length, 1, "exactly one reminder, only for the open task");
    assert.match(got[0]!, /\/remind .*https:\/\/hooks\.example\.com\/task\/tsk_[a-f0-9]{16}#t=/);
    const a = app.db.prepare("SELECT data_json FROM audit WHERE action='task.reminded'").all() as { data_json: string }[];
    assert.equal(a.length, 1);
    assert.equal(JSON.parse(a[0]!.data_json).ok, true);
    assert.doesNotMatch(a[0]!.data_json, /#t=/);
    void r1;
    const bad = app.saveWorkflow({ id: "x", name: "x", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "ask", title: "t", form: { type: "object" }, remind: { after_s: 5, step: { type: "log", message: "x" } } }] }) as { ok: boolean; errors: string[] };
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => /after_s/.test(e)) && bad.errors.some((e) => /http or action/.test(e)), JSON.stringify(bad.errors));
  } finally { await target.close(); }
});
