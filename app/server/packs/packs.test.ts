// CORE-1 proof. Lives next to the code because tests/** belongs to the quality lane; `npm test` picks up server/**/*.test.ts.
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp } from "../../tests/helpers.ts";
import { validatePack } from "./packs.ts";
import { validate, checkSchema } from "./schema.ts";
import type { AIProvider } from "../ai/provider.ts";

type Seen = { method?: string; url?: string; auth?: string; body: string };

function chatPack(over: Record<string, unknown> = {}) {
  return {
    id: "chat", name: "Chat", version: "1.0.0", description: "Post messages to a chat service.",
    secrets: ["CHAT_TOKEN"], egress_hosts: ["chat.example.com"],
    config: { base_url: "https://chat.example.com" },
    config_schema: { type: "object", properties: { base_url: { type: "string", format: "uri" } }, required: ["base_url"] },
    actions: {
      post_message: {
        title: "Post a message",
        input_schema: { type: "object", additionalProperties: false, required: ["channel", "text"], properties: { channel: { type: "string", minLength: 1, maxLength: 80 }, text: { type: "string", maxLength: 4000 } } },
        http: { method: "POST", url: "{{ config.base_url }}/api/chat.postMessage", headers: { authorization: "Bearer {{ secrets.CHAT_TOKEN }}" }, body: { channel: "{{ input.channel }}", text: "{{ input.text }}" } },
        output: { ok: "{{ response.body.ok }}", ts: "{{ response.body.ts }}" },
      },
      kick_user: {
        requires_approval: true,
        input_schema: { type: "object", required: ["user"], properties: { user: { type: "string" } } },
        http: { method: "POST", url: "{{ config.base_url }}/api/kick", headers: { authorization: "Bearer {{ secrets.CHAT_TOKEN }}" }, body: { user: "{{ input.user }}" } },
      },
    },
    ...over,
  };
}

async function setup(opts: { ai?: AIProvider; reply?: (s: Seen) => { status: number; body: string; headers?: Record<string, string> } } = {}) {
  const seen: Seen[] = [];
  const target = await listen((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      const s = { method: req.method, url: req.url, auth: req.headers.authorization, body: b };
      seen.push(s);
      const r = opts.reply?.(s) ?? { status: 200, body: '{"ok":true,"ts":"171.1"}' };
      res.writeHead(r.status, { "content-type": "application/json", ...(r.headers ?? {}) }); res.end(r.body);
    });
  });
  const packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
  const packFile = join(packsDir, "chat.json");
  writeFileSync(packFile, JSON.stringify(chatPack()));
  const app = makeApp({ packsDir, ai: opts.ai });
  app.secrets.set("CHAT_TOKEN", "xoxb-super-secret-chat-token");
  const hook = app.createHook({ name: "alerts", auth: "none" });
  const send = (b: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(b)), authReason: "t", source: "t" });
  const run = (rid: string) => ({ ...(app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null }) });
  const toMock = { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] };
  return { app, target, seen, hook, send, run, packFile, toMock };
}

test("pack action: a workflow calls chat.post_message on a local mock; pack injects only its declared secret; records are masked", async () => {
  const t = await setup();
  try {
    assert.equal(t.app.packs.list().length, 1);
    assert.deepEqual(t.app.configurePack("chat", t.toMock), { ok: true, errors: [] });
    const saved = t.app.saveWorkflow({ id: "notify", name: "notify", trigger: { hook: t.hook.id }, steps: [
      { id: "post", type: "action", action: "chat.post_message", input: { channel: "#soc", text: "Alert from {{ event.body.who }}" } },
      { id: "after", type: "log", message: "posted at {{ steps.post.output.ts }}" },
    ] });
    assert.deepEqual(saved.errors, []);
    const rid = t.send({ who: "sensor-7" }).runs[0]!;
    await t.app.engine.idle();
    assert.deepEqual(t.run(rid), { status: "succeeded", error: null });
    assert.equal(t.seen.length, 1);
    assert.equal(t.seen[0]!.method, "POST");
    assert.equal(t.seen[0]!.url, "/api/chat.postMessage");
    assert.equal(t.seen[0]!.auth, "Bearer xoxb-super-secret-chat-token");
    assert.deepEqual(JSON.parse(t.seen[0]!.body), { channel: "#soc", text: "Alert from sensor-7" });
    const step = t.app.db.prepare("SELECT input_json, output_json FROM run_steps WHERE run_id=? AND step_id='post'").get(rid) as { input_json: string; output_json: string };
    assert.deepEqual(JSON.parse(step.output_json), { ok: true, ts: "171.1" }, "output mapping applied");
    const input = JSON.parse(step.input_json);
    assert.equal(input.pack_sha256, t.app.packs.byId.get("chat")!.sha256, "the exact pack file that ran is recorded");
    assert.equal(input.request.headers.authorization, "Bearer ***");
    const logged = JSON.parse((t.app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='after'").get(rid) as { output_json: string }).output_json);
    assert.equal(logged.message, "posted at 171.1");
    const everything = JSON.stringify(t.app.db.prepare("SELECT input_json, output_json FROM run_steps").all()) + JSON.stringify(t.app.db.prepare("SELECT data_json FROM audit").all());
    assert.ok(!everything.includes("xoxb-super-secret-chat-token"), "secret never recorded");
    assert.equal(t.app.audit.verify().ok, true);
  } finally { await t.target.close(); }
});

test("removing the pack fails the run closed and sends nothing", async () => {
  const t = await setup();
  try {
    t.app.configurePack("chat", t.toMock);
    assert.equal(t.app.saveWorkflow({ id: "w", name: "w", trigger: { hook: t.hook.id }, steps: [{ id: "post", type: "action", action: "chat.post_message", input: { channel: "#a", text: "x" } }] }).ok, true);
    unlinkSync(t.packFile);
    t.app.packs.reload();
    assert.equal(t.app.packs.list().length, 0);
    const rid = t.send({}).runs[0]!;
    await t.app.engine.idle();
    const r = t.run(rid);
    assert.equal(r.status, "failed");
    assert.match(r.error!, /unknown_action: no loaded pack provides "chat.post_message"/);
    assert.equal(t.seen.length, 0, "nothing sent");
    assert.equal(t.app.saveWorkflow({ id: "w2", name: "w", trigger: { hook: "*" }, steps: [{ id: "p", type: "action", action: "chat.post_message", input: {} }] }).ok, false, "unknown actions are refused at save");
    const loads = t.app.db.prepare("SELECT data_json FROM audit WHERE action='packs.loaded' ORDER BY seq").all() as { data_json: string }[];
    assert.equal(loads.length, 2);
    assert.equal(JSON.parse(loads[1]!.data_json).packs.length, 0, "the unload is audited");
  } finally { await t.target.close(); }
});

test("pack action: input schema, egress allowlist, redirects and approval rules fail closed", async () => {
  const t = await setup({ reply: (s) => (s.url === "/api/kick" ? { status: 302, body: "", headers: { location: "http://169.254.169.254/latest/meta-data" } } : { status: 200, body: '{"ok":true}' }) });
  try {
    const wf = (id: string, steps: unknown[]) => { const r = t.app.saveWorkflow({ id, name: id, trigger: { hook: t.hook.id, when: `event.body.wf == '${id}'` }, steps }); assert.deepEqual(r.errors, [], id); };
    const fire = async (id: string) => { const rid = t.send({ wf: id }).runs[0]!; await t.app.engine.idle(); return t.run(rid); };
    const blocked = () => (t.app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='egress.blocked'").get() as { n: number }).n;

    // Egress: config moves base_url to the mock but leaves egress_hosts at the pack default -> blocked before any connection.
    t.app.configurePack("chat", { config: t.toMock.config });
    wf("egress", [{ id: "p", type: "action", action: "chat.post_message", input: { channel: "#a", text: "x" } }]);
    const e = await fire("egress");
    assert.equal(e.status, "failed");
    assert.match(e.error!, /egress_blocked \(not_allowlisted\)/);
    assert.equal(t.seen.length, 0);
    assert.equal(blocked(), 1);

    t.app.configurePack("chat", t.toMock);
    wf("schema", [{ id: "p", type: "action", action: "chat.post_message", input: { channel: "", text: "x", extra: 1 } }]);
    const s = await fire("schema");
    assert.equal(s.status, "failed");
    assert.match(s.error!, /input_invalid: input.channel: shorter than 1; input.extra: not allowed/);
    assert.equal(t.seen.length, 0);

    // requires_approval: refused at save without an earlier approval step; with one, it runs only after a human approves.
    assert.match(t.app.saveWorkflow({ id: "k0", name: "k", trigger: { hook: "*" }, steps: [{ id: "k", type: "action", action: "chat.kick_user", input: { user: "u1" } }] }).errors.join(), /requires an approval step before it/);
    wf("kick", [{ id: "ask", type: "approval", message: "kick?" }, { id: "k", type: "action", action: "chat.kick_user", input: { user: "u1" } }]);
    const rid = t.send({ wf: "kick" }).runs[0]!;
    await t.app.engine.idle();
    assert.equal(t.run(rid).status, "waiting_approval");
    assert.equal(t.seen.length, 0);
    const apr = t.app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(rid) as { id: string };
    t.app.engine.decide(apr.id, "approved", "alice");
    await t.app.engine.idle();
    // The mock answers /api/kick with a redirect to the metadata address: the allowlist holds on every hop.
    const k = t.run(rid);
    assert.equal(k.status, "failed");
    assert.match(k.error!, /egress_blocked \(not_allowlisted\).*169\.254\.169\.254/);
    assert.equal(t.seen.length, 1, "exactly one request, to the declared host; the redirect was not followed");
    assert.equal(blocked(), 2);

    assert.match(t.app.saveWorkflow({ id: "sx", name: "s", trigger: { hook: "*" }, steps: [{ id: "p", type: "action", action: "chat.post_message", input: { channel: "#a", text: "{{ secrets.CHAT_TOKEN }}" } }] }).errors.join(), /secrets are not allowed in action input/);
  } finally { await t.target.close(); }
});

test("pack action: AI-derived input needs a later human approval", async () => {
  const ai: AIProvider = { name: "spy", async complete() { return { text: JSON.stringify({ summary: "post this", severity: "high" }), model: "m", provider: "spy" }; } };
  const t = await setup({ ai });
  try {
    t.app.configurePack("chat", t.toMock);
    const triage = { id: "triage", type: "ai", instruction: "Triage. JSON with summary, severity.", input: "{{ event.body }}", expect_keys: ["summary"] };
    const post = { id: "post", type: "action", action: "chat.post_message", input: { channel: "#soc", text: "{{ steps.triage.output.json.summary }}" } };
    assert.equal(t.app.saveWorkflow({ id: "w", name: "w", trigger: { hook: t.hook.id }, steps: [triage, post] }).ok, true);
    const rid = t.send({ a: 1 }).runs[0]!;
    await t.app.engine.idle();
    assert.match(t.run(rid).error!, /tainted_input_requires_approval/);
    assert.equal(t.seen.length, 0);
  } finally { await t.target.close(); }
});

test("pack loader refuses unsafe or malformed packs and reports why", () => {
  const ok = chatPack();
  assert.deepEqual(validatePack(ok), []);
  const undeclared = chatPack({ secrets: [] });
  assert.match(validatePack(undeclared).join(), /uses secret "CHAT_TOKEN" not declared/);
  const dyn = chatPack(); (dyn.actions.post_message.http.headers as Record<string, string>).x = "{{ secrets[input.name] }}";
  assert.match(validatePack(dyn).join(), /uses secret "\[dynamic\]"/);
  const leak = chatPack(); (leak.actions.post_message as Record<string, unknown>).output = { t: "{{ secrets.CHAT_TOKEN }}" };
  assert.match(validatePack(leak).join(), /output: secrets are only available in http/);
  assert.match(validatePack(chatPack({ egress_hosts: ["https://x.com/path"] })).join(), /^egress_hosts\[0\] is not a host pattern/);
  assert.match(validatePack(chatPack({ egress_hosts: ["*.com"] })).join(), /wildcard needs a registrable domain/);
  assert.match(validatePack(chatPack({ id: "Bad Id" })).join(), /^id must match/);
  const kw = chatPack(); (kw.actions.post_message.input_schema as Record<string, unknown>).pattern = "(a+)+$";
  assert.match(validatePack(kw).join(), /unsupported keyword "pattern"/);
  const meth = chatPack(); (meth.actions.post_message.http as Record<string, unknown>).method = "TRACE";
  assert.match(validatePack(meth).join(), /http.method must be one of/);
  const expr = chatPack(); (expr.actions.post_message.http as Record<string, unknown>).url = "{{ process.exit() }}";
  assert.ok(validatePack(expr).some((e) => e.startsWith("actions.post_message:")));

  const dir = tmp();
  writeFileSync(join(dir, "a.json"), JSON.stringify(ok));
  writeFileSync(join(dir, "b.json"), JSON.stringify(undeclared));
  writeFileSync(join(dir, "c.json"), "{not json");
  writeFileSync(join(dir, "d.json"), JSON.stringify(ok)); // duplicate id
  const app = makeApp({ packsDir: dir });
  assert.deepEqual(app.packs.list().map((p) => p.file), ["a.json"]);
  assert.deepEqual(app.packs.errors.map((e) => e.file), ["b.json", "c.json", "d.json"]);
  assert.match(app.packs.errors[2]!.errors[0]!, /duplicate pack id "chat"/);
  assert.equal(app.configurePack("chat", { config: { base_url: "not a url" } }).ok, false, "config is validated against config_schema");
  assert.equal(app.configurePack("nope", {}).ok, false);
  assert.equal(app.configurePack("chat", { egress_hosts: ["a b"] }).ok, false);
});

test("input schema validator: exact messages for each keyword", () => {
  const s = { type: "object" as const, required: ["n"], additionalProperties: false, properties: { n: { type: "integer" as const, minimum: 1, maximum: 5 }, tags: { type: "array" as const, maxItems: 2, items: { type: "string" as const, enum: ["a", "b"] } }, ip: { type: "string" as const, format: "ipv4" as const } } };
  assert.deepEqual(validate({ n: 3, tags: ["a"], ip: "10.0.0.1" }, s), []);
  assert.deepEqual(validate({ n: 3.5 }, s), ["input.n: expected integer, got number"]);
  assert.deepEqual(validate({ n: 9, tags: ["a", "c", "b"], ip: "999.1.1.1" }, s), ["input.n: above 5", "input.tags: more than 2 items", "input.tags[1]: must be one of \"a\", \"b\"", "input.ip: not a valid ipv4"]);
  assert.deepEqual(validate({}, s), ["input.n: required"]);
  assert.deepEqual(validate({ n: 1, __proto__x: 1 }, s), ["input.__proto__x: not allowed"]);
  assert.deepEqual(validate("x", s), ["input: expected object, got string"]);
  assert.deepEqual(checkSchema({ type: "object", oneOf: [] }), ['schema: unsupported keyword "oneOf"']);
});
