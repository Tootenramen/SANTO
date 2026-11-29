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
