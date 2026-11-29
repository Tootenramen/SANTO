// QA: CrowdStrike answers a device action with 202 and its own `errors` list, so the step succeeds either way and each
// template has to look. The gallery's failure fixtures all have an EMPTY `resources` list, so there either half of the
// condition is enough to pass them. These replies separate the halves, above all the partial one: something accepted AND
// something refused. Built from public docs; nothing here says what the real service sends.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evalExpr, resolve } from "../server/engine/expr.ts";

const DIR = join(import.meta.dirname, "..", "templates");
type Step = { id: string; type: string; action?: string; when?: string; title?: string; severity?: string };
const using = readdirSync(DIR).filter((f) => f.endsWith(".json"))
  .map((f) => ({ f, steps: (JSON.parse(readFileSync(join(DIR, f), "utf8")) as { workflow: { steps: Step[] } }).workflow.steps }))
  .filter((t) => t.steps.some((s) => s.action === "crowdstrike.contain_host"));

const ID = { id: "d1", path: "/devices/entities/devices/v1?ids=d1" };
const NO = { code: 404, message: "not accepted" };
const REPLIES: [name: string, output: unknown, notConfirmed: boolean][] = [
  ["accepted, no errors", { resources: [ID], errors: [] }, false],
  ["partial: one accepted and one error", { resources: [ID], errors: [NO] }, true],
  ["only errors", { resources: [], errors: [NO] }, true],
  ["nothing accepted, no errors", { resources: [], errors: [] }, true],
  ["a 202 with an empty body", {}, true],
];

test("every template that contains a host through CrowdStrike is covered here", () => {
  assert.deepEqual(using.map((t) => t.f), ["crowdstrike-alert-containment.json", "directory-enumeration.json", "endpoint-isolation.json", "lateral-movement-fanout.json", "ransomware-containment.json"]);
});

for (const t of using) {
  test(`${t.f}: a containment reply is confirmed only when a device is accepted and no error is listed`, () => {
    const contain = t.steps.findIndex((s) => s.action === "crowdstrike.contain_host");
    const check = t.steps.findIndex((s) => s.id === "unaccepted");
    assert.ok(check > contain, "the check comes after the call");
    const step = t.steps[check]!;
    assert.equal(step.type, "case");
    const ctx = (steps: Record<string, unknown>) => ({ scope: { event: { body: { hostname: "H", source_host: "H" } }, steps, vars: {} }, refs: new Set<string>(), secretsOk: false }) as unknown as Parameters<typeof evalExpr>[1];
    for (const [name, output, notConfirmed] of REPLIES) {
      const c = ctx({ contain: { status: "succeeded", output } });
      assert.equal(!!evalExpr(step.when!, c), notConfirmed, name);
      if (notConfirmed) assert.match(String(resolve(step.title, c)), /containment NOT confirmed/, name);
    }
    assert.equal(!!evalExpr(step.when!, ctx({ contain: { status: "skipped" } })), false, "no call, no case");
  });
}
