// A card with a gap in it ("Text on-call  about ...", "The notice says:  Legal notice failed: false") reads as a question
// worth saying yes to, and the yes is then refused: nothing is sent, and the person believes it was. So when a field
// that is absent or blank gets an approved write refused, the card shown then says MISSING.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Step = { id: string; type: string; method?: string; url?: string; body?: unknown; input?: unknown };
type Seen = { steps: string[]; cards: string[] };

/** A value no card may print: the card says whether the event carries it instead. (outcome() lower-cases the card.) */
const SAID_ANOTHER_WAY: Record<string, string> = { "lost-device-lock:unlock_pin": "unlock pin in the event: false" };

function changed(event: unknown, path: string[], how: "absent" | "blank"): unknown {
  const copy = structuredClone(event) as Record<string, unknown>;
  let at: Record<string, unknown> | undefined = copy;
  for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
  if (!at || !(path.at(-1)! in at)) return undefined;
  if (how === "absent") delete at[path.at(-1)!];
  else at[path.at(-1)!] = "";
  return copy;
}

test("a field whose absence gets an approved write refused is shown as MISSING on the card", async () => {
  const silent: string[] = [];
  let refused = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template & { workflow: { steps: Step[] } };
    const steps = t.workflow.steps;
    const first = steps.findIndex((s) => s.type === "approval");
    if (first < 0) continue;
    const writes = steps.slice(first + 1).filter((s) => (s.type === "action" || s.type === "http") && String(s.method ?? "POST").toUpperCase() !== "GET");
    const wanted = new Map<string, string[]>();
    for (const s of writes) {
      for (const m of JSON.stringify([s.url, s.body, s.input]).matchAll(/event\.body\.([A-Za-z0-9_.]+)/g)) {
        wanted.set(m[1]!, [...new Set([...(wanted.get(m[1]!) ?? []), s.id])]);
      }
    }
    const base: (Seen | null | undefined)[] = [];
    for (const [[field, ids], how] of [...wanted].flatMap((w) => (["absent", "blank"] as const).map((h) => [w, h] as const))) {
      const left = new Set(ids);
      for (let i = 0; i < t.fixtures.length && left.size; i++) {
        const fx = t.fixtures[i]!;
        if (!fx.decisions?.includes("approved")) continue;
        const event = changed(fx.event, field.split("."), how);
        if (!event) continue;
        if (base[i] === undefined) {
          const o = await outcome(t, fx, fx.event);
          base[i] = o === "no run" ? null : (JSON.parse(o) as Seen);
        }
        const here = [...left].filter((id) => base[i]?.steps.includes(`${id}:succeeded`));
        if (!here.length) continue;
        const o = await outcome(t, fx, event);
        for (const id of here) left.delete(id);
        if (o === "no run") continue;
        const seen = JSON.parse(o) as Seen;
        const says = SAID_ANOTHER_WAY[`${t.id}:${field}`] ?? "missing";
        for (const id of here.filter((id) => seen.steps.includes(`${id}:failed`))) {
          refused++;
          if (!seen.cards.some((c) => c.includes(says))) silent.push(`${t.id} ${id}: ${field} ${how}`);
        }
      }
    }
  }
  assert.ok(refused >= 60, `only ${refused} refusals seen`);
  assert.deepEqual(silent, []);
});

// The one card above that speaks about a secret says only whether it is there.
test("lost-device-lock: no card prints the unlock PIN", async () => {
  const t = JSON.parse(readFileSync(join(DIR, "lost-device-lock.json"), "utf8")) as Template;
  let cards = 0;
  for (const fx of t.fixtures) {
    const pin = (fx.event as { unlock_pin?: string }).unlock_pin;
    if (!pin) continue;
    const event = { ...(fx.event as object), unlock_pin: "918273" };
    const o = await outcome(t, fx, event);
    if (o === "no run") continue;
    for (const c of (JSON.parse(o) as Seen).cards) {
      cards++;
      assert.ok(!c.includes("918273"), c);
      assert.ok(c.includes("unlock pin in the event: true"), c);
    }
  }
  assert.ok(cards >= 1, "no card seen with a PIN in the event");
});
