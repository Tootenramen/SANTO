// A whole number past 2^53 typed into the console must arrive as typed or not at all: read as a number it becomes another
// one (another account's id). The first test holds the approval form to the real engine.
//   node --disable-warning=ExperimentalWarning --test web/long_numbers.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

const read = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", f), "utf8").replace(/\r\n/g, "\n");
const cut = (src: string, from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
type Node = { id?: string; value: string; checked?: boolean };
const inputs = new Map<string, Node>();
const ui = vm.runInNewContext(`${cut(read("00_core.js"), "const INDENT_DEPTH", "const plural")}
${cut(read("70_approvals.js"), "function schemaInputs", "// Every pack behind the actions")}
${cut(read("50_workflows.js"), "function actionValue", "\n}\n")}\n}
${cut(read("84_tables.js"), "function tableValue", "\n}\n")}\n}
;({ roundsAway, pretty, schemaInputs, actionValue, tableValue })`, {
  h: (_tag: string, attrs: Record<string, unknown> | null) => { const n = { ...(attrs ?? {}), value: String(attrs?.value ?? "") } as Node; if (n.id) inputs.set(n.id, n); return n; },
}) as {
  roundsAway(t: string): boolean; pretty(v: unknown): string; actionValue(type: string, v: string): unknown;
  tableValue(s: string): { value?: unknown; error?: string };
  schemaInputs(schema: unknown, idp: string): { read(): Record<string, unknown> };
};
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const LONG = "12345678901234567891";

test("which text loses digits", () => {
  for (const t of [LONG, "-" + LONG, "9007199254740993", `{"id":${LONG}}`, `[1,${LONG}]`]) assert.equal(ui.roundsAway(t), true, t);
  for (const t of ["", "7", "9007199254740991", "0.1234567890123456789", "1e300", `{"id":"${LONG}"}`, `"a \\" ${LONG}"`, "ticket abc"]) assert.equal(ui.roundsAway(t), false, t);
});

test("an approval form refuses it before anything is sent; the engine never takes it as the number typed", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const form = { type: "object", required: ["account"], properties: { account: { type: "integer" } } };
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "which account?", form }] }).errors, []);
  const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const fields = ui.schemaInputs(form, "fm-a");
  inputs.get("fm-a-account")!.value = LONG;
  assert.throws(() => fields.read(), (e: Error & { status?: number; body?: { errors: string[] } }) => e.status === 422 && /account \(required\): 12345678901234567891 has more digits.*nothing was sent/.test(e.body!.errors[0]!));
  inputs.get("fm-a-account")!.value = "42";
  assert.deepEqual(plain(fields.read()), { account: 42 });
  // what the old reader sent: another number. The engine takes it, or (with core's rule for whole numbers too large to hold) refuses it
  const approval = (app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(run) as { id: string }).id;
  assert.notEqual(String(Number(LONG)), LONG);
  const sent = app.engine.decide(approval, "approved", "dana", "", { account: Number(LONG) });
  assert.ok(sent.ok || sent.error === "form_invalid", JSON.stringify(sent));
});

test("an action field keeps the text; a run then stops before sending, as the field's warning says", async () => {
  const dir = mkdtempSync(join(tmpdir(), "santo-ui-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: ["a.example.com"], actions: { go: { input_schema: { type: "object", required: ["n"], properties: { n: { type: "integer" } } }, http: { method: "POST", url: "https://a.example.com/x", body: { n: "{{ input.n }}" } } } } }));
  let sent = 0;
  const app = makeApp({ packsDir: dir, fetcher: async () => { sent++; return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; } });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "a", type: "action", action: "t.go", input: { n: ui.actionValue("integer", LONG) } }] }).errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  assert.match((app.db.prepare("SELECT error FROM runs").get() as { error: string }).error, /expected integer, got string/);
  assert.equal(sent, 0);

  assert.equal(ui.actionValue("integer", LONG), LONG);
  assert.equal(ui.actionValue("array", `[${LONG}]`), `[${LONG}]`);
  assert.equal(ui.actionValue("integer", " 42 "), 42);
  assert.equal(ui.actionValue("number", "1.5"), 1.5);
  assert.deepEqual(plain(ui.actionValue("array", `["${LONG}"]`)), [LONG]);
  assert.equal(ui.actionValue("string", LONG), LONG);
  assert.equal(ui.actionValue("integer", "{{ event.body.n }}"), "{{ event.body.n }}");
});

test("a table value keeps a long number as its digits, and refuses one buried in JSON", () => {
  assert.deepEqual(plain(ui.tableValue(LONG)), { value: LONG });
  assert.match(ui.tableValue(`{"id":${LONG}}`).error!, /Put that number in quotes/);
  assert.deepEqual(plain(ui.tableValue(`{"id":"${LONG}"}`)), { value: { id: LONG } });
  assert.deepEqual(plain(ui.tableValue("42")), { value: 42 });
  assert.deepEqual(plain(ui.tableValue("true")), { value: true });
  assert.deepEqual(plain(ui.tableValue("known scanner")), { value: "known scanner" });
  assert.deepEqual(plain(ui.tableValue("{not json " + LONG)), { value: "{not json " + LONG });
});

test("text that would lose digits is shown as it came", () => {
  assert.equal(ui.pretty(`{"id":${LONG}}`), `{"id":${LONG}}`);
  assert.equal(ui.pretty('{"id":7}'), '{\n  "id": 7\n}');
});

// pretty() runs on text a sender chose, so the check has to be one pass over it, whatever it holds.
test("a very long string does not make the check throw, and an unclosed one does not stall it", () => {
  const BS = String.fromCharCode(92), Q = String.fromCharCode(34);
  assert.equal(ui.roundsAway(Q + "x".repeat(10_000_000) + Q), false);
  assert.equal(ui.roundsAway(`[${Q}${"y".repeat(10_000_000)}${Q},${LONG}]`), true);
  const unclosed = Q + (BS + Q).repeat(80_000);
  const t0 = performance.now();
  assert.equal(ui.roundsAway(unclosed), false);
  assert.ok(performance.now() - t0 < 2_000, `took ${Math.round(performance.now() - t0)} ms`);
});
