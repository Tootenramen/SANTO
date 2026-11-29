// Three templates start with a lookup that needs a field from the event. When that field is blank, each now opens a case
// saying what was not read or locked. templates/blank_fields.test.ts only refuses a run that FAILS with nothing raised: with
// the new case switched off the run succeeds with nothing raised, which is quieter still, and that test stays green.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "../templates/fixture_run.ts";
import type { Template, Fixture } from "../templates/fixture_run.ts";

type Seen = { status: string; cases: string[] };

for (const [id, field, how, says] of [
  ["entra-risky-user-response", "user_id", "blank", /not read/],
  ["lost-device-lock", "device_id", "blank", /not looked up and not locked/],
  ["lost-device-lock", "device_id", "absent", /not looked up and not locked/],
  ["m365-phish-quarantine", "message_id", "blank", /not read/],
  ["m365-phish-quarantine", "mailbox", "blank", /not read/],
] as const) {
  test(`${id}: with ${field} ${how}, a case says what was not done`, async () => {
    const t = JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as Template;
    // The first fixture that raises a case when the event is whole.
    let chosen: Fixture | undefined;
    for (const fx of t.fixtures) {
      const o = await outcome(t, fx, fx.event);
      if (o !== "no run" && (JSON.parse(o) as Seen).cases.length) { chosen = fx; break; }
    }
    assert.ok(chosen, "a fixture raises a case");
    const event = structuredClone(chosen.event) as Record<string, unknown>;
    assert.ok(field in event, `the fixture's event has ${field}`);
    if (how === "absent") delete event[field]; else event[field] = "";
    const o = await outcome(t, chosen, event);
    // A trigger that needs the field starts no run for an absent one: that is the trigger's rule, not these cases'.
    assert.notEqual(o, "no run");
    const seen = JSON.parse(o) as Seen;
    assert.ok(seen.cases.some((c) => says.test(c)), `${seen.status}: ${JSON.stringify(seen.cases)}`);
  });
}
