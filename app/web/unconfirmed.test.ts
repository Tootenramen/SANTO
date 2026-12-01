// A call whose reply fails the pack's acceptance rule still "succeeds". The run page has to say it is not confirmed. The
// records read here are ones the real engine wrote against a stand-in service.
//   node --disable-warning=ExperimentalWarning --test web/unconfirmed.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, listen } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const body = src.slice(src.indexOf("function unconfirmedActions"), src.indexOf("// What the server knows this run changed"));
const { unconfirmedActions, unsureNames, clippedLine } = vm.runInNewContext(`${body};({ unconfirmedActions, unsureNames, clippedLine })`) as {
  unconfirmedActions(rec: unknown): string[]; unsureNames(a: string[]): string; clippedLine(list: string[]): string;
};
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

test("the engine's record of a refused-in-the-reply call is named; an accepted one is not", async () => {
  const mock = await listen((req, res) => {
    let sent = "";
    req.on("data", (c) => (sent += c));
    req.on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ done: (JSON.parse(sent) as { ids: string[] }).ids.slice(0, 1) })); });
  });
  const dir = mkdtempSync(join(tmpdir(), "santo-ui-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    hold: { input_schema: { type: "object", required: ["ids"], properties: { ids: { type: "array", items: { type: "string" } } } },
      http: { method: "POST", url: `${mock.url}/hold`, body: { ids: "{{ input.ids }}" } }, requires_approval: true, accepted_when: "len(output.body.done) == len(input.ids)" },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "t.hold", input: { ids: "{{ event.body.ids }}" } },
    ] }).errors, []);
    const record = async (ids: string[]) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ids })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      return JSON.parse((app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='act'").get(run) as { input_json: string }).input_json) as unknown;
    };
    const partial = await record(["a", "b"]);
    assert.deepEqual(plain(unconfirmedActions(partial)), ["t.hold"]);
    assert.deepEqual(plain(unconfirmedActions({ goal: "g", requests: [partial] })), ["t.hold"], "an agent step lists its calls");
    assert.deepEqual(plain(unconfirmedActions(await record(["c"]))), []);
  } finally { await mock.close(); }
});

test("a record too large to keep, as the engine replaces it, is still read; a loop names each call once and does not understate", async () => {
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { res.setHeader("content-type", "application/json"); res.end('{"done":false}'); }); });
  const dir = mkdtempSync(join(tmpdir(), "santo-ui-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", required: ["text", "title"], properties: { text: { type: "string" }, title: { type: "string", maxLength: 20 } } }, clip: ["title"],
      http: { method: "POST", url: `${mock.url}/note`, body: { text: "{{ input.text }}", title: "{{ input.title }}" } }, requires_approval: true, accepted_when: "output.body.done == true" },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const call = (id: string) => ({ id, type: "action", action: "t.note", input: { text: "{{ event.body.text }}", title: "{{ event.body.title }}" } });
    const record = async (step: object, body: object, source: string) => {
      assert.deepEqual(app.saveWorkflow({ id: "w", name: source, trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, step] }).errors, []);
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      return JSON.parse((app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='act'").get(run) as { input_json: string }).input_json) as { truncated?: boolean };
    };
    const big = await record(call("act"), { text: "x".repeat(150_000), title: "a title longer than twenty characters" }, "big");
    assert.equal(big.truncated, true, "the record was meant to be too large");
    assert.deepEqual(plain(unconfirmedActions(big)), ["t.note"]);
    const loop = await record({ id: "act", type: "foreach", items: "{{ event.body.items }}", do: call("one") }, { text: "s", title: "a title longer than twenty characters", items: Array.from({ length: 25 }, (_, i) => i) }, "loop");
    assert.equal(unsureNames(unconfirmedActions(loop)), "t.note (at least 20 calls)", "25 were sent and the record lists 20");
  } finally { await mock.close(); }
});

test("repeats are named once with how many; one call is just named", () => {
  assert.equal(unsureNames(["a.x"]), "a.x");
  assert.equal(unsureNames(["a.x", "b.y", "a.x", "a.x"]), "a.x (3 calls), b.y");
  assert.match(clippedLine(Array(20).fill("text (a.x)")), /^Cut to fit the service's length limit: text \(a\.x\) in at least 20 calls\. /);
});

test("a confirmed:false that is only something sent, not the engine's record, claims nothing", () => {
  assert.deepEqual(plain(unconfirmedActions({ method: "POST", url: "u", body: { confirmed: false } })), []);
  assert.deepEqual(plain(unconfirmedActions({ action: "x", confirmed: false })), []);
  assert.deepEqual(plain(unconfirmedActions({ action: "x", pack_sha256: "s", input: { confirmed: false } })), []);
  assert.deepEqual(plain(unconfirmedActions(null)), []);
});
