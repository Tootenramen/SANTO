// A pack action refuses an input longer than its `maxLength`. For an id that is right. For text a person reads (a page's
// summary, an SMS, a ticket's title, the note on a block) it meant that a long alert title or file path paged nobody. So a
// pack lists its display-text fields in `clip` and the engine cuts those, never ids (server/packs/clip.ts).
// Not covered: a raw `http` step has no cut, and neither has a field under another name. No live service was tried.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

/** Input names that hold text a person reads. A pack that gives one a maxLength has to say it may be cut. */
const READ_BY_A_PERSON = /^(summary|title|description|body|text|message|note|subject|name|content|comment|reason|short_description)$/;

test("every pack lists its display-text fields in clip", () => {
  const missing: string[] = [];
  let fields = 0;
  const packs = join(DIR, "..", "packs");
  for (const f of readdirSync(packs).filter((n) => n.endsWith(".json")).sort()) {
    const p = JSON.parse(readFileSync(join(packs, f), "utf8")) as { actions?: Record<string, { clip?: string[]; input_schema: { properties?: Record<string, { type?: string; maxLength?: number; format?: string; enum?: unknown }> } }> };
    for (const [name, a] of Object.entries(p.actions ?? {})) {
      for (const [k, v] of Object.entries(a.input_schema.properties ?? {})) {
        if (!READ_BY_A_PERSON.test(k) || v.type !== "string" || !v.maxLength || v.format || v.enum) continue;
        if (f === "fortigate.json" && k === "name") continue; // an object name is an identifier: too long is refused, never cut
        fields++;
        if (!a.clip?.includes(k)) missing.push(`${f.slice(0, -5)}.${name} ${k}`);
      }
    }
  }
  assert.ok(fields >= 30, `only ${fields} fields checked`);
  assert.deepEqual(missing, []);
});

// template, event.body field, a length the source could really send, the step that then fails
const ROWS: [string, string, number, string][] = [
  ["siem-alert-paging", "title", 1100, "page"], // PagerDuty summary: 1024
  ["critical-alert-sms-escalation", "title", 1650, "sms"], // SMS body: 1600
  ["sast-finding-to-engineering", "file", 260, "issue"], // Linear title: 255
  ["snyk-critical-issue", "package", 240, "ticket"], // Jira summary: 255
];

for (const [id, field, length, step] of ROWS) {
  test(`${id}: a ${length}-character ${field} still sends "${step}"`, async () => {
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
