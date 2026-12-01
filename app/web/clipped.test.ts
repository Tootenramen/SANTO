// A long title is cut to a service's limit before it is sent, and a dry run puts a placeholder where only a reply could
// say what goes. The run page and the dry run have to say both. The records read here are ones the real engine wrote.
//   node --disable-warning=ExperimentalWarning --test web/clipped.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const body = src.slice(src.indexOf("// Text the engine cut to a service's length limit"), src.indexOf("// What the server knows this run changed"));
const ui = vm.runInNewContext(`${body};({ clippedFields, clippedLine, dryPlaceholderLine })`) as {
  clippedFields(rec: unknown): string[]; clippedLine(list: string[], dry?: boolean): string; dryPlaceholderLine(input: unknown): string;
};
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const dir = mkdtempSync(join(tmpdir(), "santo-ui-"));
writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: ["t.example.com"], actions: {
  find: { input_schema: { type: "object", properties: {} }, http: { url: "https://t.example.com/find" }, output: { key: "{{ response.body.key }}" } },
  page: { input_schema: { type: "object", required: ["title"], properties: { title: { type: "string", maxLength: 12 }, key: { type: "string" } } },
    clip: ["title"], http: { method: "POST", url: "https://t.example.com/page", body: { title: "{{ input.title }}", key: "{{ input.key }}" } } },
} }));

test("the engine's record of a cut field and its dry-run placeholder are both worded", async () => {
  const app = makeApp({ packsDir: dir, fetcher: (async () => ({ status: 200, headers: { "content-type": "application/json" }, body: Buffer.from('{"key":"k1"}'), truncated: false })) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  const wf = { id: "w", name: "w", trigger: { hook }, steps: [{ id: "info", type: "action", action: "t.find", input: {} },
    { id: "page", type: "action", action: "t.page", input: { title: "{{ event.body.title }}", key: "{{ steps.info.output.key }}" } }] };
  assert.deepEqual(app.saveWorkflow(wf).errors, []);
  const send = (title: string) => app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title })), authReason: "t", source: "t" });
  const long = send("a title that is far too long");
  await app.engine.idle();
  const record = (run: string) => JSON.parse((app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='page'").get(run) as { input_json: string }).input_json) as unknown;
  const live = record(long.runs[0]!);
  assert.deepEqual(plain(ui.clippedFields(live)), ["title (t.page)"]);
  assert.deepEqual(plain(ui.clippedFields({ goal: "g", requests: [live] })), ["title (t.page)"], "an agent step lists its calls");
  assert.equal(ui.clippedLine(["title (t.page)"]), `Cut to fit the service's length limit: title (t.page). The cut text ends with "…" and the rest was not sent.`);
  assert.equal(ui.dryPlaceholderLine(live), "", "a live record has no placeholder");

  const dry = await app.engine.dryRun(wf as never, app.ingress.scopeOf(long.event_id)!);
  assert.deepEqual(plain(ui.clippedFields(dry.steps[1]!.input)), ["title (t.page)"]);
  assert.match(ui.clippedLine(["title (t.page)"], true), /would not be sent/);
  assert.match(ui.dryPlaceholderLine(dry.steps[1]!.input), /^NOT-KNOWN-IN-A-DRY-RUN marks a value the dry run cannot know/);
  assert.equal(ui.dryPlaceholderLine(dry.steps[0]!.input), "");

  const short = send("short");
  await app.engine.idle();
  assert.deepEqual(plain(ui.clippedFields(record(short.runs[0]!))), []);
  assert.equal(ui.clippedLine([]), "");
});

test("a clipped list that is only something sent, not the engine's record, claims nothing", () => {
  assert.deepEqual(plain(ui.clippedFields({ method: "POST", url: "u", body: { clipped: ["title"] } })), []);
  assert.deepEqual(plain(ui.clippedFields({ action: "x", clipped: ["title"] })), []);
  assert.deepEqual(plain(ui.clippedFields({ action: "x", pack_sha256: "s", input: { clipped: ["title"] } })), []);
  assert.deepEqual(plain(ui.clippedFields(null)), []);
});

const insight = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "88_insight.js"), "utf8").replace(/\r\n/g, "\n");
const card = vm.runInNewContext(`${insight.slice(insight.indexOf("// Calls in the preview whose text"), insight.indexOf("// What the approver is really approving"))};({ previewCuts, previewCutLine })`,
  { parseJ: (s: string) => { try { return JSON.parse(s); } catch { return null; } } }) as { previewCuts(a: { preview_json: string }): string[]; previewCutLine(list: string[]): string };

test("the real engine's approval preview and loop record are read: what will be cut is said before the buttons", async () => {
  const app = makeApp({ packsDir: dir, fetcher: (async () => ({ status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}"), truncated: false })) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  const page = (id: string, title: string) => ({ id, type: "action", action: "t.page", input: { title } });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [
    { id: "ask", type: "approval", message: "page?" },
    page("one", "{{ event.body.title }}"), page("fits", "short"),
    { id: "each", type: "foreach", items: "{{ event.body.names }}", do: page("inner", "{{ item }} is far too long") },
  ] }).errors, []);
  const run = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title: "a title that is far too long", names: ["web-01", "web-02"] })), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const ap = app.db.prepare("SELECT id, preview_json FROM approvals").get() as { id: string; preview_json: string };
  const cuts = plain(card.previewCuts(ap));
  assert.equal(cuts[0], "title (t.page, step one)", ap.preview_json);
  assert.ok(!cuts.some((c) => c.includes("step fits")), cuts.join(" | "));
  assert.match(card.previewCutLine(cuts), /^Cut to fit the service's length limit: title \(t\.page, step one\)[\s\S]*If you approve, the cut text is what is sent/);
  app.engine.decide(ap.id, "approved", "alice");
  await app.engine.idle();
  const each = JSON.parse((app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='each'").get(run) as { input_json: string }).input_json) as unknown;
  assert.deepEqual(plain(ui.clippedFields(each)), ["title (t.page)", "title (t.page)"], "a cut inside a loop is on the loop's record");
});

test("alike calls are counted, a long list is bounded, and a preview with nothing cut says nothing", () => {
  const of = (items: unknown[]) => ({ preview_json: JSON.stringify({ items }) });
  const item = (step: string) => ({ action: "t.page", step, clipped: ["title"] });
  assert.deepEqual(plain(card.previewCuts(of([item("a"), item("a"), item("a")]))), ["title (t.page, step a), 3 requests"]);
  assert.match(card.previewCutLine(card.previewCuts(of("abcdefg".split("").map(item)))), /step e\); and 2 more\. /);
  assert.deepEqual(plain(card.previewCuts(of([{ action: "t.page", step: "a", input: { clipped: ["title"] } }, null, { action: "x", step: "b", clipped: [] }]))), []);
  assert.deepEqual(plain(card.previewCuts({ preview_json: "not json" })), []);
  assert.equal(card.previewCutLine([]), "");
});
