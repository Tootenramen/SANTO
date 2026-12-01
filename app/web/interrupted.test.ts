// A run cut off by a restart in the middle of a step that acts may or may not have taken effect. The record read here is
// the one the real engine's recover() writes for a run that was inside a web request.
//   node --disable-warning=ExperimentalWarning --test web/interrupted.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "61_interrupted.js"), "utf8").replace(/\r\n/g, "\n");
type Run = { id: string; workflow_id: string; status: string; error: string | null; created_at: number; finished_at: number | null };
type Node = { text: string };
const h = (_tag: string, _attrs: unknown, ...kids: unknown[]): Node => ({ text: kids.flat(9).map((k) => (k && typeof k === "object" ? (k as Node).text : k ?? "")).join(" ") });
const ui = vm.runInNewContext(`${src};({ wasCutOff, cutOffRuns, cutOffNotice, CUT_OFF_DAYS })`, {
  h, icon: () => null, notLoaded: (what: string) => ({ text: what + " could not be loaded" }), ago: () => "1m ago", wfName: (id: string) => "wf " + id, store: { set() {} }, plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`, Date,
}) as { wasCutOff(run: unknown): boolean; cutOffRuns(runs: Run[], now: number): Run[]; cutOffNotice(runs: Run[]): Node | null; CUT_OFF_DAYS: number };

test("the engine's own record of a run cut off inside a web request is recognised", async () => {
  let asked!: () => void;
  const reached = new Promise<void>((r) => { asked = r; });
  let answer!: () => void;
  const held = new Promise<void>((r) => { answer = r; });
  const app = makeApp({ fetcher: (async () => { asked(); await held; return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; }) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [{ id: "block-it", type: "http", method: "POST", url: "https://edr.example.com/isolate", body: {} }] }).errors, []);
  const rid = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await reached;
  const row = () => app.db.prepare("SELECT id, workflow_id, status, error, created_at, finished_at FROM runs WHERE id=?").get(rid) as unknown as Run;
  assert.equal(ui.wasCutOff(row()), false, "a run under way is not cut off");
  assert.deepEqual(app.engine.recover().interrupted, [rid]);
  const cut = row();
  assert.equal(ui.wasCutOff(cut), true, String(cut.error));
  assert.equal((app.db.prepare("SELECT status FROM run_steps WHERE run_id=?").get(rid) as { status: string }).status, "interrupted", "the step's status is the one the run page words");
  const audit = app.db.prepare("SELECT data_json FROM audit WHERE action='run.interrupted'").get() as { data_json: string } | undefined;
  assert.ok(audit, "recover() writes the audit row the feed words");
  assert.equal((JSON.parse(audit.data_json) as { step: string }).step, "block-it", "the feed line names the step");
  answer();
  await app.engine.idle();
});

test("only the engine's sentence counts, only for a while, and Home says what a person has to do", () => {
  const now = Date.now();
  const run = (id: string, error: string, age = 1000, status = "failed"): Run => ({ id, workflow_id: id, status, error, created_at: now - age, finished_at: now - age });
  const said = 'isolate: interrupted: the process stopped during action step "isolate"; it may or may not have taken effect';
  assert.equal(ui.wasCutOff(run("a", said)), true);
  assert.equal(ui.wasCutOff(run("a", said, 1000, "succeeded")), false);
  assert.equal(ui.wasCutOff(run("a", `post: http 500: ${said}`)), false, "words inside another error do not count");
  assert.equal(ui.wasCutOff(run("a", "post: connection interrupted")), false);
  const old = (ui.CUT_OFF_DAYS + 1) * 86_400_000;
  assert.deepEqual(ui.cutOffRuns([run("a", said), run("b", said, old), run("c", "x: http 500")], now).map((r) => r.id), ["a"]);
  assert.equal(ui.cutOffNotice([run("b", said, old), run("c", "x: http 500")]), null);
  assert.match(ui.cutOffNotice(null as never)!.text, /Whether a restart cut a run off could not be loaded/);
  const crowded = ui.cutOffNotice([...Array.from({ length: 499 }, (_, i) => run("f" + i, "x: http 500")), run("a", said)])!.text;
  assert.match(crowded, /Only the 500 newest failed runs are looked at, so there may be more/);
  assert.doesNotMatch(crowded, /A run stays here for 7 days/);
  const one = ui.cutOffNotice([run("a", said)])!.text;
  assert.match(one, /1 run cut off by a restart in the last 7 days/);
  assert.match(one, /may or may not have taken effect, and SANTO did not try it again\. Check in the other system/);
  assert.doesNotMatch(one, /more under Runs/);
  assert.match(ui.cutOffNotice(["a", "b", "c", "d", "e"].map((id) => run(id, said)))!.text, /5 runs cut off[\s\S]*2 more under Runs, Failed/);
});
