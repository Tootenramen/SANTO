// A missing field equals null. Before this, `event.body.alert != null` was true for an event with no alert at all.
import test from "node:test";
import assert from "node:assert/strict";
import { evalExpr } from "./expr.ts";
import { makeApp } from "../../tests/helpers.ts";

test("== and != treat a missing field as null; other values are still compared strictly", () => {
  const scope = { event: { body: { present: "x", nul: null, zero: 0, empty: "", no: false } } };
  const ev = (e: string) => evalExpr(e, { scope, refs: new Set(), secretsOk: false });
  const table: [string, boolean][] = [
    ["event.body.absent == null", true], ["event.body.absent != null", false], ["event.body.nul == null", true],
    ["event.body.a.b.c != null", false], ["event.body.present != null", true], ["event.body.zero == null", false],
    ["event.body.empty == null", false], ["event.body.no == null", false], ["event.body.absent == event.body.nul", true],
    ["event.body.absent == ''", false], ["event.body.absent == false", false], ["event.body.absent != 'x'", true],
    ["event.body.zero == '0'", false],
  ];
  for (const [e, want] of table) assert.equal(ev(e), want, e);
});

test("a `!= null` trigger starts no run for an event that lacks the field", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id, when: "event.body.alert != null" }, steps: [{ id: "l", type: "log", message: "x" }] }).ok, true);
  const send = (body: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" });
  assert.equal(send({ note: "no alert here" }).runs.length, 0);
  assert.equal(send({ alert: null }).runs.length, 0);
  assert.equal(send({ alert: "beacon" }).runs.length, 1);
  await app.engine.idle();
});
