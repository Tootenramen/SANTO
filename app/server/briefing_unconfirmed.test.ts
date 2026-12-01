// A briefing row stands for many events. It says "not confirmed" when a run on ANY of them made a call its reply did not
// confirm, also one older than the ids the row lists: the console cannot work that out from the row.
import test from "node:test";
import assert from "node:assert/strict";
import { watchBriefing, BRIEFING_ALIKE_IDS } from "./briefing.ts";
import { makeApp } from "../tests/helpers.ts";

test("a grouped row is marked for an unconfirmed run on any event it stands for, and only that row", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "edr", auth: "none" });
  const send = (body: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" }).event_id;
  const ids = Array.from({ length: BRIEFING_ALIKE_IDS + 3 }, () => send({ title: "widget moved", widget: "blue" }));
  const other = send({ title: "gadget moved", gadget: "red" });
  const brief = () => watchBriefing(app.db, (id) => app.ingress.scopeOf(id), { now: Date.now() + 1000 });
  const run = app.db.prepare("INSERT INTO runs (id, workflow_id, workflow_version, event_id, status, ctx_json, created_at, unconfirmed) VALUES (?, 'w', 1, ?, 'succeeded', '{}', ?, ?)");
  const marks = () => { const b = brief(); return { rows: b.needs_you.map((i) => [i.event_id === other, i.alike, i.unconfirmed]).sort(), b }; };

  assert.deepEqual(marks().rows, [[false, ids.length - 1, false], [true, 0, false]]);
  // The first event sent is the oldest: past the ids the row lists. Every event gets a run, so that "has a run", which
  // splits rows, is the same for all of them.
  for (const [i, id] of ids.entries()) run.run(`run_${i}`, id, 1, i === 0 ? 1 : 0);
  run.run("run_other", other, 1, 0);
  const { rows, b } = marks();
  assert.deepEqual(rows, [[false, ids.length - 1, true], [true, 0, false]]);
  const row = b.needs_you.find((i) => i.event_id !== other)!;
  assert.ok(![row.event_id, ...row.alike_ids].includes(ids[0]!), "the marked event is not among the ids the row lists");
  assert.deepEqual(b.markdown.split("\n").filter((l) => l.includes("(a change not confirmed)")).map((l) => l.includes(row.event_id)), b.do_first.some((i) => i.event_id === row.event_id) ? [true, true] : [true]);
});
