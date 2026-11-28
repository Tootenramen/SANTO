import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen, startIngress } from "./helpers.ts";
import { rng, value } from "../qa/fuzz/admin.ts";

// Fuzz of the PAR-9 public task page (the only unauthenticated, outside-facing page besides /hook). CONTRACT: hostile answers
// with the RIGHT token get 4xx (never 5xx, never a runtime error text) until one valid answer, which is accepted exactly
// once; wrong tokens are 404 and then throttled (429); the run resumes once; the audit chain verifies afterwards.
const LEAK = /TypeError|ReferenceError|RangeError|Cannot read propert|is not a function|SQLITE_|\n\s+at \S+ \(/;
const form = { type: "object", required: ["was_me"], properties: { was_me: { type: "boolean" }, where: { type: "string", maxLength: 80 }, how: { type: "string", enum: ["laptop", "phone"] } } };

test("task page fuzz: hostile answers are refused, one valid answer lands once, wrong tokens get throttled", { timeout: 120_000 }, async () => {
  const sent: string[] = [];
  const target = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; sent.push(`${req.url} ${b}`); res.end("{}"); });
  const app = makeApp({ publicUrl: "https://hooks.example.com/" });
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "signin", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "verify", name: "verify", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Was it you?", message: "sign-in", form, ttl_s: 3600 },
      { id: "notify", type: "http", method: "POST", url: `${target.url}/notify`, body: { text: "{{ steps.ask.output.url }}" } },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" },
      { id: "act", type: "http", method: "POST", url: `${target.url}/act`, when: "steps.answer.output.answered", body: { was_me: "{{ steps.answer.output.answer.was_me }}" } },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"user":"dana"}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const [, tid, tok] = /\/task\/(tsk_[a-f0-9]{16})#t=([A-Za-z0-9_-]+)/.exec(sent[0]!)!;
    const post = async (t: unknown, answer: unknown, raw?: string) => {
      const r = await fetch(`${ing.url}/task/${tid}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.7" }, body: raw ?? JSON.stringify({ t, answer }) });
      return { status: r.status, text: await r.text() };
    };

    const r = rng(11);
    const bad: string[] = [];
    for (let i = 0; i < 150; i++) {
      // hostile answers: random values, wrong types for each field, extra keys, prototype keys; never a valid one
      const pick = r.int(4);
      const answer = pick === 0 ? value(r) : pick === 1 ? { was_me: value(r) } : pick === 2 ? { was_me: true, how: r.pick(["tablet", "", "LAPTOP", 1]) } : JSON.parse(`{"__proto__":{"was_me":true},"where":"x"}`);
      if (answer && typeof answer === "object" && !Array.isArray(answer) && typeof (answer as { was_me?: unknown }).was_me === "boolean" && pick !== 2) continue;
      const x = await post(tok, answer);
      if (x.status >= 500 || x.status === 200 || LEAK.test(x.text)) bad.push(`${x.status} ${x.text.slice(0, 120)} <answer ${JSON.stringify(answer)?.slice(0, 80)}>`);
    }
    for (const raw of ["null", "[]", "\"x\"", "{\"t\":null}", "{", "1"]) { const x = await post(undefined, undefined, raw); if (x.status >= 500 || x.status === 200 || LEAK.test(x.text)) bad.push(`${x.status} ${x.text.slice(0, 120)} <raw ${raw}>`); }
    assert.deepEqual(bad, [], "hostile answers must be refused with a 4xx and no runtime error text");
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "waiting_timer", "a refused answer resumed the run");

    assert.equal((await post(tok, { was_me: true, how: "laptop" })).status, 200);
    assert.notEqual((await post(tok, { was_me: false })).status, 200, "a task is answered once");
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded");
    assert.deepEqual(sent.filter((s) => s.startsWith("/act")), ['/act {"was_me":true}'], "acted once, on the accepted answer");

    const wrong: number[] = [];
    for (let i = 0; i < 40; i++) wrong.push((await post(`${tok}x${i}`, { was_me: true })).status);
    assert.ok(wrong.every((s) => s === 404 || s === 429 || s === 422), JSON.stringify(wrong));
    assert.ok(wrong.includes(429), `wrong tokens were never throttled: ${JSON.stringify(wrong)}`);
    assert.ok(app.audit.verify().ok);
    assert.equal(Object.hasOwn(Object.prototype, "was_me"), false);
  } finally { await ing.close(); await target.close(); }
});
