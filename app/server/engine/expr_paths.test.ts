// What an expression reads, however it is spelled: the engine's own questions about a workflow ("does anything read this
// reply?") must not depend on the author writing a dot where a bracket means the same.
import test from "node:test";
import assert from "node:assert/strict";
import { pathsIn, templatesIn } from "./expr.ts";
import { makeApp } from "../../tests/helpers.ts";

test("a path is the same path with dots, brackets or spaces, and text inside a string is not one", () => {
  for (const src of ["steps.a.output.json.x == 1", "steps['a'].output['json'].x == 1", "steps . a [\"output\"] . json . x == 1"])
    assert.deepEqual(pathsIn(src), [["steps", "a", "output", "json", "x"]], src);
  assert.deepEqual(pathsIn("len(event.body.list[0]) > 0 && 'steps.a.output' == str(steps)"), [["event", "body", "list", "0"], ["steps"]]);
  assert.deepEqual(pathsIn("steps.a.output == 'unterminated"), []);
  assert.deepEqual(templatesIn("x {{ vars.a }} y {{ steps['b'].status }}").map((e) => pathsIn(e)[0]), [["vars", "a"], ["steps", "b", "status"]]);
});

test("a set step that would set nothing is refused when it is saved", () => {
  const app = makeApp({});
  const hook = app.createHook({ name: "h", auth: "none" });
  const save = (set: object) => app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "s", type: "set", ...set }] }).errors.join();
  for (const bad of [{ values: { a: 1 } }, { vars: "a" }, { vars: [1] }, {}]) assert.match(save(bad), /vars required: an object of names and values/, JSON.stringify(bad));
  assert.equal(save({ vars: { a: 1 } }), "");
});

test("a dry run says a condition reads a reply it never gets, in either spelling", async () => {
  const app = makeApp({});
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: ["api.example.test"] }, steps: [
    { id: "ask_api", type: "http", method: "POST", url: "https://api.example.test/x" },
    { id: "dotted", type: "log", message: "m", when: "steps.ask_api.output.status == 200" },
    { id: "bracket", type: "log", message: "m", when: "steps['ask_api'].output.status == 200" },
    { id: "unrelated", type: "log", message: "m", when: "event.body.note == 'steps.ask_api.output'" },
  ] });
  assert.deepEqual(saved.errors, []);
  const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).event_id!;
  const r = await app.dryRun("w", ev);
  const noted = (id: string) => /reads the reply of ask_api/.test((r as { steps: { id: string; note?: string }[] }).steps.find((s) => s.id === id)!.note ?? "");
  assert.deepEqual(["dotted", "bracket", "unrelated"].map(noted), [true, true, false]);
});
