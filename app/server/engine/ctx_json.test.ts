// A run is saved after every step. The event can be megabytes, so it is turned into text once, and what is saved is unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("a run of several steps turns its event into text once, and each save holds exactly the whole context", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const steps = [
    { id: "keep", type: "set", vars: { first: "{{ event.body.list[0] }}", all: "{{ event.body }}" } },
    ...Array.from({ length: 6 }, (_, i) => ({ id: `note${i}`, type: "log", message: "{{ vars.first }}" })),
    { id: "ask", type: "approval", message: "go on?" },
    { id: "last", type: "log", message: "{{ event.body.marker }}" },
  ];
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps }).errors, []);
  const body = { marker: "once-only-marker", list: ["a \"quoted\" one", "two lines"], nested: { n: 1.5, none: null } };

  const real = JSON.stringify;
  let times = 0;
  // Counts the serialisations that include the event while the run is under way (not the ones that store the new run).
  let counting = false;
  JSON.stringify = ((v: unknown, ...more: []) => {
    const text = real(v, ...more) as string;
    if (counting && v && typeof v === "object" && ((v as { body?: { marker?: string } }).body?.marker === body.marker || (v as { event?: { body?: { marker?: string } } }).event?.body?.marker === body.marker)) times++;
    return text;
  }) as typeof JSON.stringify;
  let rid: string;
  try {
    rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(real(body)), authReason: "t", source: "t" }).runs[0]!;
    counting = true;
    await app.engine.idle();
  } finally { JSON.stringify = real; }
  // "{{ event.body }}" puts the body itself in a var; that copy is serialised with the vars, and is not what is counted here.
  assert.equal(times, 1);

  const saved = () => (app.db.prepare("SELECT ctx_json FROM runs WHERE id=?").get(rid) as { ctx_json: string }).ctx_json;
  const parked = saved(), ctx = JSON.parse(parked) as { event: { body: unknown }; vars: { all: unknown }; steps: Record<string, unknown> };
  assert.equal(parked, real(ctx), "the saved text is what serialising the whole context gives");
  assert.equal(Object.keys(ctx)[0], "event");
  assert.deepEqual(ctx.event.body, body);
  assert.deepEqual(ctx.vars.all, body);
  assert.equal(Object.keys(ctx.steps).length, 7);

  app.engine.decide((app.db.prepare("SELECT id FROM approvals").get() as { id: string }).id, "approved", "alice");
  await app.engine.idle();
  assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(rid) as { status: string }).status, "succeeded");
  assert.deepEqual((JSON.parse(saved()) as { event: { body: unknown } }).event.body, body);
});
