// The server names two kinds of trouble that never block a workflow: parts that would come out blank, and conditions
// that would misread a yes or no. Each is shown under its own heading. The lists here are ones the real server wrote.
//   node --disable-warning=ExperimentalWarning --test web/readiness_warnings.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

type El = { tag: string; attrs: Record<string, string> | null; kids: unknown[] };
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "82_gallery.js"), "utf8").replace(/\r\n/g, "\n");
const body = src.slice(src.indexOf("// Two lists the server never blocks on"), src.indexOf("function readinessList"));
const h = (tag: string, attrs: Record<string, string> | null, ...kids: unknown[]): El => ({ tag, attrs, kids: kids.flat() });
const ui = vm.runInNewContext(`${body};({ readinessWarnings, hasWarnings })`, { h }) as { readinessWarnings(r: unknown): El | null; hasWarnings(r: unknown): boolean };
const text = (n: unknown): string => (typeof n === "string" ? n : n ? (n as El).kids.map(text).join(" ") : "");
const ids = (n: unknown): string[] => (n && typeof n !== "string" ? [...((n as El).attrs?.["data-testid"] ? [(n as El).attrs!["data-testid"]!] : []), ...(n as El).kids.flatMap(ids)] : []);

const app = makeApp();
const hook = app.createHook({ name: "h", auth: "none" });
app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ blocked: "false", host: "a" })), authReason: "t", source: "t" });
const readiness = (when: string, message: string) => app.workflowReadiness({ trigger: { hook: hook.id, when }, steps: [{ id: "l", type: "log", message }] as never });
const YES_NO = "Conditions that could misread a yes or no. It can still be turned on.";
const BLANK = "Parts of this would come out blank. It can still be turned on.";

test("a condition warning has its own heading and is not called blank", () => {
  const r = readiness("event.body.blocked == true", "on {{ event.body.host }}");
  const box = ui.readinessWarnings(r);
  assert.equal(ui.hasWarnings(r), true);
  assert.deepEqual(ids(box), ["readiness-condition-warnings"]);
  assert.ok(text(box).startsWith(YES_NO), text(box));
  assert.match(text(box), /write bool\(event\.body\.blocked\) == true/);
  assert.ok(!text(box).includes("come out blank"));
});

test("both kinds are two boxes, blanks first; neither is nothing", () => {
  const both = ui.readinessWarnings(readiness("event.body.blocked == true", "on {{ event.body.hots }}"));
  assert.deepEqual(ids(both), ["readiness-warnings", "readiness-condition-warnings"]);
  assert.ok(text(both).startsWith(BLANK));
  const blank = readiness("bool(event.body.blocked) == true", "on {{ event.body.hots }}");
  assert.deepEqual(ids(ui.readinessWarnings(blank)), ["readiness-warnings"]);
  const none = readiness("bool(event.body.blocked) == true", "on {{ event.body.host }}");
  assert.equal(ui.readinessWarnings(none), null);
  assert.equal(ui.hasWarnings(none), false);
  assert.equal(ui.readinessWarnings(undefined), null);
});
