// A run's caveats outside the run page's own badges: what ANA says about each step, and what is said about a loop that
// failed partway (the engine keeps no record of the calls it had made; the first test holds that to the real engine).
//   node --disable-warning=ExperimentalWarning --test web/run_caveats.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

const read = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", f), "utf8").replace(/\r\n/g, "\n");
const runs = read("60_runs.js"), ana = read("90_ana.js");
const cut = (src: string, from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
const ui = vm.runInNewContext(`${cut(runs, "function unconfirmedActions", "// What the server knows this run changed")}
${cut(runs, "function partwayLine", "function explainFailure")}
${cut(ana, "function anaStepLine", "// The record the address points at")};({ anaStepLine, partwayLine })`) as {
  anaStepLine(s: unknown): string; partwayLine(s: unknown, def?: unknown): string;
};

test("a loop that fails after a call went out has no record of it, and the page says calls may exist", async () => {
  let sent = 0;
  const app = makeApp({ fetcher: async () => ({ status: ++sent === 1 ? 200 : 500, headers: {}, body: Buffer.from("{}"), truncated: false }) });
  const hook = app.createHook({ name: "h", auth: "none" });
  const loop = { id: "each", type: "foreach", items: "{{ event.body.items }}", do: { id: "one", type: "http", method: "POST", url: "https://edr.example.com/x", body: {} } };
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [loop] }).errors, []);
  const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"items":[1,2]}'), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const row = app.db.prepare("SELECT type, status, input_json FROM run_steps WHERE run_id=? AND step_id='each'").get(run) as { type: string; status: string; input_json: string | null };
  assert.equal(sent, 2);
  assert.equal(row.status, "failed");
  assert.match(ui.partwayLine(row, loop), /^Calls it made before it failed may have reached the other system, and they are not listed here\./);
});

test("it is said only of a loop or parallel step with no record that could have acted", () => {
  const row = (type: string, input_json: string | null = null) => ({ type, status: "failed", input_json });
  assert.equal(ui.partwayLine(row("http"), { type: "http" }), "");
  assert.equal(ui.partwayLine(row("foreach", '{"items":2}'), { do: { type: "action" } }), "", "a record that was kept speaks for itself");
  assert.equal(ui.partwayLine(row("foreach"), { do: { type: "log" } }), "");
  assert.match(ui.partwayLine(row("foreach", '{"items":2,"partway":true,"requests":[]}'), { do: { type: "action" } }), /may have reached the other system, and not all of them are listed here./, "only the marked calls are kept");
  assert.equal(ui.partwayLine(row("parallel"), { branches: [{ type: "set" }, { type: "log" }] }), "");
  assert.notEqual(ui.partwayLine(row("parallel"), { branches: [{ type: "set" }, { type: "action" }] }), "");
  assert.notEqual(ui.partwayLine(row("foreach"), {}), "", "a definition that cannot be read");
  assert.notEqual(ui.partwayLine(row("parallel", "null"), {}), "");
});

test("ANA does not call a step plainly succeeded when its reply did not confirm it, its text was cut, or it was cut off", () => {
  const rec = (o: object) => JSON.stringify({ action: "slack.post_message", pack_sha256: "ab", ...o });
  assert.equal(ui.anaStepLine({ step_id: "post", status: "succeeded", input_json: rec({}) }), "post: succeeded");
  assert.equal(ui.anaStepLine({ step_id: "post", status: "succeeded", input_json: rec({ confirmed: false, clipped: ["text"] }) }),
    "post: succeeded; but the reply to slack.post_message does not confirm it. Check in the other system; text was cut to fit a length limit: text (slack.post_message)");
  assert.equal(ui.anaStepLine({ step_id: "isolate", status: "interrupted", input_json: null }), "isolate: interrupted; it may or may not have taken effect. Check in the other system");
  assert.equal(ui.anaStepLine({ step_id: "ask", status: "waiting_approval", input_json: "not json" }), "ask: waiting approval");
});
