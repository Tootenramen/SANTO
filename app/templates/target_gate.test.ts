// A person is asked to approve an action on a target. If the event gave no target, or only spaces, the action is refused
// when it runs: the person has approved something that cannot happen. So no approval is asked then, and a case says why.
// A refused action with no approval before it (a lookup, say) is not covered; a refused notice is not either.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Step = { id: string; type: string; action?: string; input?: unknown };
type Loaded = Template & { workflow: { steps: Step[] } };
/** "template step" -> why it is left alone. */
const LEFT = new Set([
  "lost-device-lock lock_mac", // one approval covers two systems; the PIN is only for one
  "critical-alert-sms-escalation sms", // the page is the point; a missing phone number is reported by the failed step
  "phishing-triage detonate", // reads the first of a list of links
]);
const SPACES = String.fromCharCode(32, 9, 0x200b, 32);

test("no approval is asked for an action whose target the event left blank or out", async () => {
  const asked: string[] = [];
  let ran = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Loaded;
    const steps = t.workflow.steps;
    for (const [i, s] of steps.entries()) {
      if (s.type !== "action" || !steps.slice(0, i).some((x) => x.type === "approval") || LEFT.has(`${t.id} ${s.id}`)) continue;
      const fields = [...new Set([...JSON.stringify(s.input ?? {}).matchAll(/event\.body\.([A-Za-z0-9_.]+)/g)].map((m) => m[1]!))];
      for (const field of fields) {
        for (const fx of t.fixtures) {
          const base = await outcome(t, fx, fx.event);
          if (base === "no run" || !(JSON.parse(base) as { steps: string[] }).steps.includes(`${s.id}:succeeded`)) continue;
          for (const how of ["spaces", "absent"] as const) {
            const event = structuredClone(fx.event) as Record<string, unknown>;
            const path = field.split(".");
            let at: Record<string, unknown> | undefined = event;
            for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
            if (!at || !(path.at(-1)! in at)) break;
            if (how === "spaces") at[path.at(-1)!] = SPACES; else delete at[path.at(-1)!];
            const o = await outcome(t, fx, event);
            if (o === "no run") continue;
            ran++;
            const seen = JSON.parse(o) as { steps: string[]; cards: string[] };
            if (seen.cards.length && seen.steps.includes(`${s.id}:failed`)) asked.push(`${t.id} ${s.id}: ${field} ${how}`);
          }
          break;
        }
      }
    }
  }
  assert.ok(ran >= 30, `only ${ran} changed runs`);
  assert.deepEqual(asked, []);
});

test("when no approval is asked for lack of a target, a case says so", async () => {
  const silent: string[] = [];
  let checked = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Loaded;
    for (const s of t.workflow.steps.filter((x) => x.id.startsWith("unnamed_"))) {
      const action = t.workflow.steps.find((x) => x.id === s.id.slice("unnamed_".length));
      assert.ok(action, `${t.id} ${s.id}: no step of that name`);
      const field = /event\.body\.([A-Za-z0-9_.]+)/.exec(JSON.stringify(action.input ?? {}))?.[1];
      for (const fx of t.fixtures) {
        const base = await outcome(t, fx, fx.event);
        if (base === "no run" || !(JSON.parse(base) as { steps: string[] }).steps.includes(`${action.id}:succeeded`)) continue;
        const event = structuredClone(fx.event) as Record<string, unknown>;
        let at: Record<string, unknown> | undefined = event;
        for (const k of field!.split(".").slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
        if (!at) continue;
        at[field!.split(".").at(-1)!] = SPACES;
        const o = await outcome(t, fx, event);
        if (o === "no run") continue;
        checked++;
        if (!(JSON.parse(o) as { steps: string[] }).steps.includes(`${s.id}:succeeded`)) silent.push(`${t.id} ${s.id}`);
        break;
      }
    }
  }
  assert.ok(checked >= 15, `only ${checked} cases checked`);
  assert.deepEqual(silent, []);
});
