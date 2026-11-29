// A pack action refuses an input longer than its `maxLength`. For an id that is right. For text a person reads (a page's
// summary, an SMS, a ticket's title) it means a long alert title or file path pages nobody and files nothing. The run fails
// and shows as failed, so this is not silent; the notice is still lost. No expression can shorten a value, so a template
// cannot fix this. Asked of core: a pack names its display-text fields and the engine cuts those to maxLength, never ids.
// Marked `todo` until then: it runs and fails.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

// template, event.body field, a length the source could really send, the step that then fails
const ROWS: [string, string, number, string][] = [
  ["siem-alert-paging", "title", 1100, "page"], // PagerDuty summary: 1024
  ["critical-alert-sms-escalation", "title", 1650, "sms"], // SMS body: 1600
  ["sast-finding-to-engineering", "file", 260, "issue"], // Linear title: 255
  ["snyk-critical-issue", "package", 240, "ticket"], // Jira summary: 255
];

for (const [id, field, length, step] of ROWS) {
  test(`${id}: a ${length}-character ${field} still sends "${step}"`, { todo: "needs the engine to cut display text to maxLength (core)" }, async () => {
    const t = JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as Template;
    let ran = 0;
    for (const fx of t.fixtures) {
      const base = await outcome(t, fx, fx.event);
      if (base === "no run" || !(JSON.parse(base) as { steps: string[] }).steps.includes(`${step}:succeeded`)) continue;
      ran++;
      const o = await outcome(t, fx, { ...(fx.event as object), [field]: "a/".repeat(length).slice(0, length) });
      assert.ok((JSON.parse(o) as { steps: string[] }).steps.includes(`${step}:succeeded`), o);
    }
    assert.ok(ran > 0, `no fixture runs "${step}"`);
  });
}
