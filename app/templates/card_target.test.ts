// A person approves what the card says. If the card names someone ({{ event.body.user }}) and the approved write acts on
// another field (user_id), an event that pairs one person's name with another's id gets the wrong account approved, and a
// missing id cannot be seen. So every event field that fills a later write's URL or pack input is on a card before it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR } from "./fixture_run.ts";

type Step = { id: string; type: string; method?: string; url?: string; input?: unknown; message?: string; values?: Record<string, unknown>; vars?: Record<string, unknown> };

/** Input to an action that must NOT be printed on a card, with the reason. */
const NOT_SHOWN: Record<string, string> = { "lost-device-lock:unlock_pin": "the PIN that unlocks the locked Mac; a card is read and kept by more people than may unlock it" };

const refs = (x: unknown) => [...JSON.stringify(x ?? "").matchAll(/event\.body\.([A-Za-z0-9_.]+)/g)].map((m) => m[1]!);

test("every event field that chooses what an approved write acts on is on a card before it", () => {
  const wrong: string[] = [];
  const excused = new Set<string>();
  let writes = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as { id: string; workflow: { steps: Step[] } };
    const vars: Record<string, string[]> = {};
    const via = (x: unknown) => [...refs(x), ...[...JSON.stringify(x ?? "").matchAll(/vars\.([A-Za-z0-9_]+)/g)].flatMap((m) => vars[m[1]!] ?? [])];
    const shown = new Set<string>();
    let approvals = 0;
    for (const s of t.workflow.steps) {
      if (s.type === "set") for (const [k, v] of Object.entries(s.values ?? s.vars ?? {})) vars[k] = via(v);
      if (s.type === "approval") { approvals++; for (const r of via(s.message)) shown.add(r); }
      if (!approvals || (s.type !== "http" && s.type !== "action") || String(s.method ?? "POST").toUpperCase() === "GET") continue;
      const target = [...new Set(via(s.type === "http" ? s.url : s.input))];
      if (target.length) writes++;
      for (const r of target) {
        if (NOT_SHOWN[`${t.id}:${r}`]) excused.add(`${t.id}:${r}`);
        else if (!shown.has(r)) wrong.push(`${t.id} ${s.id}: ${r}`);
      }
    }
  }
  assert.ok(writes > 40, `only ${writes} writes checked`);
  assert.deepEqual(wrong, []);
  assert.deepEqual([...excused].sort(), Object.keys(NOT_SHOWN).sort(), "an exception no longer applies");
});
