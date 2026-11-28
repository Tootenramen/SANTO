// CORE-2 proof: a dry run sends nothing to the target and persists nothing; the real run of the same workflow does send.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp } from "../../tests/helpers.ts";
import type { AIProvider } from "../ai/provider.ts";

test("dry run: shows every step's would-be request (secrets masked), sends nothing, creates no run/case/approval", async () => {
  const seen: string[] = [];
  const target = await listen((req, res) => { seen.push(`${req.method} ${req.url}`); res.end('{"ok":true,"ts":"1"}'); });
  try {
    const dir = join(tmp(), "packs"); mkdirSync(dir);
    writeFileSync(join(dir, "chat.json"), JSON.stringify({ id: "chat", name: "Chat", version: "1", secrets: ["CHAT_TOKEN"], egress_hosts: ["chat.example.com"], config: { base_url: "https://chat.example.com" },
      actions: { post: { input_schema: { type: "object", required: ["text"], properties: { text: { type: "string" } } }, http: { method: "POST", url: "{{ config.base_url }}/post", headers: { authorization: "Bearer {{ secrets.CHAT_TOKEN }}" }, body: { text: "{{ input.text }}" } } } } }));
    const ai: AIProvider = { name: "spy", async complete() { return { text: '{"summary":"bad","severity":"high"}', model: "m", provider: "spy" }; } };
    const app = makeApp({ packsDir: dir, ai });
    app.secrets.set("CHAT_TOKEN", "xoxb-very-secret-value");
    app.configurePack("chat", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] });
    const hook = app.createHook({ name: "h", auth: "none" });
    const steps = [
      { id: "t", type: "ai", instruction: "x", input: "{{ event.body }}" },
      { id: "ask", type: "approval", message: "Post {{ steps.t.output.json.summary }}?" },
      { id: "post", type: "action", action: "chat.post", input: { text: "{{ steps.t.output.json.summary }}" } },
      { id: "kase", type: "case", title: "Alert {{ event.body.who }}", severity: "{{ steps.t.output.json.severity }}" },
      { id: "nap", type: "wait", seconds: 60 },
      { id: "skip", type: "log", message: "never", when: "1 == 2" },
    ];
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id, when: "event.body.go == true" }, steps }).ok, true);
    // Store an event that does NOT trigger the workflow (go=false), then dry-run the workflow against it.
    const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"who":"bob","go":false}'), authReason: "t", source: "t" }).event_id;
    const counts = () => ["runs", "cases", "approvals", "run_steps"].map((t) => (app.db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n);
    const before = counts();
    const r = await app.dryRun("w", ev);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.outcome, "succeeded");
    assert.deepEqual(r.steps.map((s) => `${s.id}:${s.status}`), ["t:succeeded", "ask:would_wait", "post:succeeded", "kase:succeeded", "nap:would_wait", "skip:skipped"]);
    const post = r.steps[2]! as { input: { request: { url: string; headers: Record<string, string>; body: unknown } }; note: string };
    assert.equal(post.input.request.url, `${target.url}/post`);
    assert.equal(post.input.request.headers.authorization, "Bearer ***");
    assert.deepEqual(post.input.request.body, { text: "bad" });
    assert.equal(post.note, "not sent (dry run)");
    assert.equal(r.steps[1]!.input && (r.steps[1]!.input as { message: string }).message, "Post bad?");
    assert.deepEqual(seen, [], "the dry run sent nothing");
    assert.deepEqual(counts(), before, "and persisted no run, case, approval or step");
    assert.ok(!JSON.stringify(r).includes("xoxb-very-secret-value"));

    // A draft with a policy problem reports it as the real run would, still without sending.
    const draft = { id: "d", name: "d", trigger: { hook: hook.id }, steps: [steps[0], { ...steps[2], id: "p2" }] };
    const bad = await app.dryRun(draft, ev);
    assert.equal(bad.ok && bad.outcome, "failed");
    assert.match((bad.ok && bad.error) || "", /tainted_input_requires_approval/);
    assert.equal((await app.dryRun({ id: "BAD" }, ev)).ok, false);
    assert.equal((await app.dryRun("w", "evt_nope")).ok, false);

    // The real run of the same workflow does send (after the human approves; the wait parks it, which we skip by tick).
    const real = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"who":"bob","go":true}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(real) as { id: string }).id, "approved", "alice");
    await app.engine.idle();
    assert.deepEqual(seen, ["POST /post"]);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='workflow.dry_run'").get() as { n: number }).n, 2);
  } finally { await target.close(); }
});
