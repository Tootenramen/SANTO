// "How often would this have started?" for a draft, from the hook's stored events, before anything is turned on.
// Only the start condition is read: no step runs and no model is asked.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../tests/helpers.ts";
import { RECENT_BYTES, RECENT_EVENTS } from "./drafted.ts";

const BOOT = "bootstrap-token-for-this-test";

function setup() {
  let asked = 0;
  const ai = { name: "counting", complete: async () => { asked++; return { text: "{}", model: "m", provider: "counting" }; } };
  const app = makeApp({ ai });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  const send = (body: unknown) => app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" });
  const fixture = app.templates.get("endpoint-isolation")!.fixtures[0]!.event as Record<string, unknown>;
  const draft = (recent: boolean) => app.drafted.list(hook, ["crowdstrike"], 20, { recent })!.drafts.find((d) => d.template_id === "endpoint-isolation")!;
  return { app, hook, send, fixture, draft, asked: () => asked };
}

test("a draft says how many of the stored events would have started it, and agrees with what turning it on does", async () => {
  const { app, hook, send, fixture, draft, asked } = setup();
  send(fixture);
  send({ hostname: "LT-0042" });
  send({ other: true });
  send(fixture);
  const d = draft(true);
  assert.ok(d.trigger.when, "this template has a start condition");
  assert.deepEqual(d.recent, { checked: 4, matched: 2 });
  assert.equal(draft(false).recent, undefined, "the ordinary answer does not carry the count");
  assert.equal(asked(), 0);
  for (const table of ["workflows", "runs", "cases"]) assert.equal((app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0, table);

  // The same four events against the workflow once it is on.
  const events = (app.db.prepare("SELECT id FROM events WHERE hook_id=? ORDER BY seq").all(hook) as { id: string }[]).map((e) => app.ingress.scopeOf(e.id)!);
  assert.deepEqual(app.saveWorkflow({ id: "on", name: "on", trigger: d.trigger, steps: [{ id: "say", type: "log", message: "x" }] }).errors, []);
  assert.equal(events.flatMap((e) => app.engine.onEvent(e)).length, 2);
  await app.engine.idle();
});

test("only the newest events are read, and one too large for what is left is passed over", () => {
  const { send, fixture, draft } = setup();
  send(fixture);
  for (let i = 0; i < RECENT_EVENTS; i++) send({ other: i });
  assert.deepEqual(draft(true).recent, { checked: RECENT_EVENTS, matched: 0 }, "the match is older than what is read");
  send(fixture);
  send({ ...fixture, padding: "x".repeat(900_000) });
  send({ ...fixture, padding: "y".repeat(900_000) });
  send({ ...fixture, padding: "z".repeat(900_000) });
  assert.ok(3 * 900_000 > RECENT_BYTES && 2 * 900_000 < RECENT_BYTES - 100_000);
  // Newest first: two large ones fit, the third does not, and the small ones behind it are still read.
  assert.deepEqual(draft(true).recent, { checked: RECENT_EVENTS - 1, matched: 3 });
});

test("the console's route gives the count only when it is asked for", async () => {
  const { app, hook, send, fixture } = setup();
  send(fixture);
  const admin = await startAdmin(app, BOOT);
  try {
    const get = async (q: string) => {
      const r = await fetch(`${admin.url}/api/hooks/${hook}/drafts?pack=crowdstrike&limit=20${q}`, { headers: { authorization: `Bearer ${BOOT}` } });
      return ((await r.json()) as { drafts: { template_id: string; recent?: unknown }[] }).drafts.find((d) => d.template_id === "endpoint-isolation")!;
    };
    assert.deepEqual((await get("&recent=1")).recent, { checked: 1, matched: 1 });
    assert.equal((await get("")).recent, undefined);
    assert.equal((await get("&recent=0")).recent, undefined);
  } finally { await admin.close(); }
});
