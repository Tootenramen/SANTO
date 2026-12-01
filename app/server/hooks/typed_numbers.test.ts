// A whole number too large to hold exactly, answered to a task or sent to the admin API, must never arrive as another
// number: the next step would act on a different id. It is refused where a number is wanted and kept as digits where text is.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { makeApp, listen, startIngress, startAdmin } from "../../tests/helpers.ts";

const BIG = "12345678901234567891"; // JSON.parse makes this 12345678901234567000

test("a long number answered to a task is refused by a number field and kept exact by a text field", async () => {
  const sent: string[] = [];
  const target = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; sent.push(`${req.url} ${b}`); res.end("{}"); });
  const app = makeApp({ publicUrl: "https://hooks.example.com/" });
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const form = { type: "object", required: ["account"], properties: { account: { type: "integer" }, ref: { type: "string", maxLength: 40 } } };
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "ask", title: "Which?", message: "m", form, ttl_s: 3600 },
      { id: "link", type: "http", method: "POST", url: `${target.url}/link`, body: { text: "{{ steps.ask.output.url }}" } },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" },
      { id: "act", type: "http", method: "POST", url: `${target.url}/act`, when: "steps.answer.output.answered", body: { a: "{{ steps.answer.output.answer }}" } },
    ] }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    await app.engine.idle();
    const [, tid, tok] = /\/task\/(tsk_[a-f0-9]{16})#t=([A-Za-z0-9_-]+)/.exec(sent[0]!)!;
    const post = async (answer: string) => {
      const r = await fetch(`${ing.url}/task/${tid}`, { method: "POST", headers: { "content-type": "application/json" }, body: `{"t":"${tok}","answer":${answer}}` });
      return { status: r.status, json: (await r.json()) as { errors?: string[] } };
    };
    const refused = await post(`{"account":${BIG}}`);
    assert.equal(refused.status, 422);
    assert.match(String(refused.json.errors), /account/);
    assert.equal((await post(`{"account":7,"ref":"x"}`.replace('"x"', `"${BIG}"`))).status, 200);
    await app.engine.idle();
    assert.deepEqual(sent.filter((s) => s.startsWith("/act")), [`/act {"a":{"account":7,"ref":"${BIG}"}}`]);
  } finally { await ing.close(); await target.close(); }
});

test("the public page sends a long whole number as the digits that were typed, and other numbers as numbers", async () => {
  const app = makeApp({});
  const ing = await startIngress(app);
  try {
    const js = await (await fetch(`${ing.url}/task/app.js`)).text();
    const fn = /function typed\(v\)\{[^\n]*?\}(?=\n)/.exec(js);
    assert.ok(fn, "the page has typed()");
    const typed = vm.runInNewContext(`(${fn[0]})`) as (v: string) => unknown;
    assert.equal(typed(BIG), BIG);
    assert.equal(typed(`-${BIG}`), `-${BIG}`);
    assert.equal(typed("9007199254740992"), "9007199254740992");
    assert.equal(typed("9007199254740991"), 9007199254740991);
    assert.equal(typed("-12"), -12);
    assert.equal(typed("1.5"), 1.5);
    assert.equal(typed("1e300"), 1e300);
    assert.match(js, /v=typed\(v\)/, "and the form uses it");
  } finally { await ing.close(); }
});

test("a long number in an admin request body is not rounded: a table keeps its digits", async () => {
  const app = makeApp({});
  const admin = await startAdmin(app, "tok");
  try {
    const call = async (path: string, raw?: string) => {
      const r = await fetch(`${admin.url}${path}`, { method: raw === undefined ? "GET" : "POST", headers: { authorization: "Bearer tok", "content-type": "application/json" }, ...(raw === undefined ? {} : { body: raw }) });
      return { status: r.status, text: await r.text() };
    };
    assert.equal((await call("/api/tables", `{"name":"ids"}`)).status, 201);
    assert.equal((await call("/api/tables/ids/rows", `{"rows":[{"key":"a","value":{"id":${BIG},"n":5}}]}`)).status, 200);
    assert.ok((await call("/api/tables/ids")).text.includes(`{"id":"${BIG}","n":5}`));
    assert.equal((await call("/api/tables", `{"name":`)).status, 400, "bad JSON is still refused");
  } finally { await admin.close(); }
});
