// Sources rename and drop fields. A template whose deciding field is absent must not end green having shown nobody: it
// would log a conclusion the event never supported ("does not look like beaconing", "within SLA (12 days, )").
// Rule: from every fixture that opens a case or asks for approval, remove each event field, one at a time. If a run still
// happens and succeeds, it opens a case, asks, or writes to a service, or the field is listed below with the reason. Each
// number is also replaced by "n/a": every comparison with it is then false, so a threshold is silently not met. Every
// field is also sent blank.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

/** Fields whose absence may end a run quietly, and why that is not a false clean result. */
const QUIET_OK: Record<string, string> = {
  "phish-reporter-feedback:verdict": "an empty verdict is a report still under review, which the log says; the reporter is not told anything",
  "case-import-row:title": "the log says the row has no title and was not imported",
  "m365-phish-quarantine:message_id": "the log says the report has no message id, so there is nothing to act on",
  "serverless-function-backdoor:requestParameters.authType": "an update may leave the auth type unchanged and out of the record; a create without it does open a case",
};

const fields = (o: unknown, path: string[] = []): string[][] => Object.entries((o ?? {}) as Record<string, unknown>).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v)
  ? fields(v, [...path, k])
  : [[...path, k]]));

function without(event: unknown, path: string[]): unknown {
  const copy = structuredClone(event);
  delete (path.slice(0, -1).reduce((x, k) => (x as Record<string, unknown>)[k], copy) as Record<string, unknown>)[path.at(-1)!];
  return copy;
}

/** The ways a deciding field goes wrong: gone, blank (how a CSV import and many tools say "unknown"), and (for a number) present but not a number. */
function broken(event: unknown, path: string[]): { how: string; event: unknown }[] {
  const gone = { how: "without", event: without(event, path) };
  const copy = structuredClone(event);
  const at = path.slice(0, -1).reduce((x, k) => (x as Record<string, unknown>)[k], copy) as Record<string, unknown>;
  const set = (value: string) => { const c = structuredClone(event); (path.slice(0, -1).reduce((x, k) => (x as Record<string, unknown>)[k], c) as Record<string, unknown>)[path.at(-1)!] = value; return c; };
  const blank = { how: "blank", event: set("") };
  if (typeof at[path.at(-1)!] !== "number") return [gone, blank];
  return [gone, blank, { how: "unreadable", event: set("n/a") }];
}

type Seen = { status: string; calls: string[]; cards: string[]; cases: string[] };
const shows = (o: Seen) => o.cases.length > 0 || o.cards.length > 0;

const used = new Set<string>();
const templates = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template);
for (const t of templates) {
  test(`${t.id}: a missing event field does not end quietly`, async () => {
    const wrong: string[] = [];
    for (const fx of t.fixtures) {
      if (fx.decisions?.includes("rejected")) continue;
      const first = await outcome(t, fx, fx.event);
      if (first === "no run" || !shows(JSON.parse(first) as Seen)) continue;
      for (const path of fields(fx.event)) {
        const name = path.join(".");
        for (const bad of broken(fx.event, path)) {
        const text = await outcome(t, fx, bad.event);
        if (text === "no run") continue; // the trigger asks for the field: that is the template saying it needs it
        const got = JSON.parse(text) as Seen;
        if (got.status !== "succeeded" || shows(got) || got.calls.some((c) => !c.startsWith("get "))) continue;
        if (`${t.id}:${name}` in QUIET_OK) used.add(`${t.id}:${name}`);
        else wrong.push(`${fx.name}: ${bad.how} ${name}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });
}

test("every listed quiet field is still quiet (a stale line would hide a later change)", () => {
  assert.deepEqual(Object.keys(QUIET_OK).filter((k) => !used.has(k)), []);
});
