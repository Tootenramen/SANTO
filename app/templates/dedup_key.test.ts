// PagerDuty folds a trigger that reuses an open dedup_key into the incident already open, Opsgenie does the same with an
// alias, and TheHive refuses a second alert with the same sourceRef. That is wanted for a repeat of one thing. It is not
// when the field that names the thing is missing or renamed: "deletion-" is then the key of every such alert, and only the
// first one pages. So a key built from an event field falls back to the event's own id, which no two deliveries share.
// What the vendors do with a reused key is from their documented API behaviour; no live service was tried.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template, Fixture } from "./fixture_run.ts";

/** Pack action -> the input that is the key, and where that key is in the request body. */
const KEYS: Record<string, [string, (body: Record<string, unknown>) => unknown]> = {
  "pagerduty.trigger": ["dedup_key", (b) => b.dedup_key],
  "opsgenie.create_alert": ["alias", (b) => b.alias],
  "thehive.create_alert": ["source_ref", (b) => b.sourceRef],
};

/** "template:field" whose absence means nothing is sent at all. */
/** These templates' triggers need the field, so no run starts: BACKLOG, FOR THE DIRECTOR, the [CD] trigger question. */
const SENDS_NOTHING = new Set([
  "aws-key-exposed:access_key_id", "certificate-expiry:domain", "honeytoken-tripped:token_name", "ransomware-containment:device_id",
]);

type Step = { id: string; type: string; action?: string; input?: Record<string, unknown> };

/** The keys this run sent for one action. */
async function sentKeys(t: Template, fx: Fixture, event: unknown, action: string): Promise<string[]> {
  const sent: { url: string; body: string }[] = [];
  await outcome(t, fx, event, sent);
  return sent.flatMap((r) => {
    let body: Record<string, unknown>;
    try { body = JSON.parse(r.body) as Record<string, unknown>; } catch { return []; }
    const k = KEYS[action]![1](body ?? {});
    return typeof k === "string" ? [k] : [];
  });
}

function without(event: unknown, path: string[]): unknown {
  const copy = structuredClone(event) as Record<string, unknown>;
  let at: Record<string, unknown> | undefined = copy;
  for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
  delete at?.[path.at(-1)!];
  return copy;
}

/** The field sent empty, or as only spaces and unseen characters (made from code points, so this file shows what they are). */
const BLANKS: [string, string][] = [["empty", ""], ["only spaces", String.fromCharCode(32, 9, 0x200b, 32)]];

function blanked(event: unknown, path: string[], value: string): unknown {
  const copy = structuredClone(event) as Record<string, unknown>;
  let at: Record<string, unknown> | undefined = copy;
  for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
  if (!at || !(path.at(-1)! in at)) return undefined;
  at[path.at(-1)!] = value;
  return copy;
}

const rows = readdirSync(DIR).filter((n) => n.endsWith(".json")).sort().flatMap((f) => {
  const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template;
  return (t.workflow as { steps: Step[] }).steps.filter((s) => s.action && KEYS[s.action]).flatMap((s) =>
    [...String(s.input?.[KEYS[s.action!]![0]] ?? "").matchAll(/event\.body\.([A-Za-z0-9_.]+)/g)].map((m) => ({ t, action: s.action!, field: m[1]! })));
});

test("the rule covers the paging and alerting templates", () => assert.ok(rows.length >= 12, `only ${rows.length} keys`));

for (const { t, action, field } of rows) {
  test(`${t.id}: without ${field}, two events do not share one ${KEYS[action]![0]}`, async () => {
    const path = field.split(".");
    let checked = 0;
    for (const fx of t.fixtures) {
      const [whole] = await sentKeys(t, fx, fx.event, action);
      if (!whole) continue;
      // With the field there, a repeat is one thing: the same key.
      assert.deepEqual(await sentKeys(t, fx, fx.event, action), [whole], "a repeat keeps its key");
      const event = without(fx.event, path);
      const first = await sentKeys(t, fx, event, action), second = await sentKeys(t, fx, event, action);
      // A template that needs the field to start, or to reach this step, sends nothing: no key to share.
      if (!first.length && !second.length) continue;
      checked++;
      assert.notEqual(first[0], second[0], `both events sent "${first[0]}"`);
      break;
    }
    // Rows where nothing is sent without the field are listed, so that a template that stops paging is noticed.
    assert.equal(checked, SENDS_NOTHING.has(`${t.id}:${field}`) ? 0 : 1, `${t.id}:${field}`);
  });
}

// A field that is there and says nothing names the thing no better than a missing one.
for (const [label, value] of BLANKS) {
  test(`with a key's field sent ${label}, two events do not share one key`, async () => {
    const shared: string[] = [];
    let checked = 0;
    for (const { t, action, field } of rows) {
      for (const fx of t.fixtures) {
        const event = blanked(fx.event, field.split("."), value);
        if (!event || !(await sentKeys(t, fx, fx.event, action)).length) continue;
        const first = await sentKeys(t, fx, event, action), second = await sentKeys(t, fx, event, action);
        if (!first.length && !second.length) continue;
        checked++;
        if (first[0] === second[0]) shared.push(`${t.id}: ${field} ${label}, both sent ${JSON.stringify(first[0])}`);
        break;
      }
    }
    assert.ok(checked >= 8, `only ${checked} keys compared`);
    assert.deepEqual(shared, []);
  });
}

// The same actions require more than the key (a PagerDuty event needs a source). A page must not be refused because the
// field that fills one of its inputs is missing.
const inputs = readdirSync(DIR).filter((n) => n.endsWith(".json")).sort().flatMap((f) => {
  const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template;
  return (t.workflow as { steps: Step[] }).steps.filter((s) => s.action && KEYS[s.action]).flatMap((s) =>
    [...new Set([...JSON.stringify(s.input).matchAll(/event\.body\.([A-Za-z0-9_.]+)/g)].map((m) => m[1]!))].map((field) => ({ t, step: s.id, field })));
});

test("a missing event field never gets a page or an alert refused", async () => {
  const refused: string[] = [];
  let ran = 0;
  for (const { t, step, field } of inputs) {
    for (const fx of t.fixtures) {
      const base = await outcome(t, fx, fx.event);
      if (base === "no run" || !(JSON.parse(base) as { steps: string[] }).steps.includes(`${step}:succeeded`)) continue;
      const o = await outcome(t, fx, without(fx.event, field.split(".")));
      if (o === "no run") continue;
      ran++;
      if ((JSON.parse(o) as { steps: string[] }).steps.includes(`${step}:failed`)) refused.push(`${t.id} ${step}: without ${field}`);
    }
  }
  assert.ok(ran >= 20, `only ${ran} runs`);
  assert.deepEqual(refused, []);
});

// SANTO refuses a blank pack input (a page's source, say), so a fallback has to apply to a field that is only spaces too.
for (const [label, value] of BLANKS) {
  test(`an event field sent ${label} never gets a page or an alert refused`, async () => {
    const refused: string[] = [];
    let ran = 0;
    for (const { t, step, field } of inputs) {
      for (const fx of t.fixtures) {
        const base = await outcome(t, fx, fx.event);
        if (base === "no run" || !(JSON.parse(base) as { steps: string[] }).steps.includes(`${step}:succeeded`)) continue;
        const event = blanked(fx.event, field.split("."), value);
        if (!event) continue;
        const o = await outcome(t, fx, event);
        if (o === "no run") continue;
        ran++;
        if ((JSON.parse(o) as { steps: string[] }).steps.includes(`${step}:failed`)) refused.push(`${t.id} ${step}: ${field} ${label}`);
        break;
      }
    }
    assert.ok(ran >= 20, `only ${ran} runs`);
    assert.deepEqual(refused, []);
  });
}

// A field may also arrive as another type: SIEMs send numeric alert ids and account numbers, and a resource list is a
// list. A pack input that is only {{ x }} keeps x's type, and the pack refuses anything but text. Sent as text, a list
// reads as JSON. A whole number above 2^53 has already been rounded when SANTO reads the body; that is not fixed here.
const LONG = "x".repeat(5000);
const OTHER_TYPES: [string, (text: string) => unknown][] = [["a number", () => 4815162342], ["a list", (text) => [text, "second"]], ["5,000 characters long", (text) => text + LONG]];

function withValue(event: unknown, path: string[], make: (text: string) => unknown): unknown {
  const copy = structuredClone(event) as Record<string, unknown>;
  let at: Record<string, unknown> | undefined = copy;
  for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
  const key = path.at(-1)!;
  if (!at || typeof at[key] !== "string") return undefined;
  at[key] = make(at[key] as string);
  return copy;
}

for (const [label, make] of OTHER_TYPES) {
  test(`a text field sent as ${label} never gets a page or an alert refused`, async () => {
    const refused: string[] = [];
    let ran = 0;
    for (const { t, step, field } of inputs) {
      for (const fx of t.fixtures) {
        const base = await outcome(t, fx, fx.event);
        if (base === "no run" || !(JSON.parse(base) as { steps: string[] }).steps.includes(`${step}:succeeded`)) continue;
        const event = withValue(fx.event, field.split("."), make);
        if (!event) continue;
        const o = await outcome(t, fx, event);
        if (o === "no run") continue;
        ran++;
        if ((JSON.parse(o) as { steps: string[] }).steps.includes(`${step}:failed`)) refused.push(`${t.id} ${step}: ${field} as ${label}`);
        break;
      }
    }
    assert.ok(ran >= 20, `only ${ran} runs`);
    assert.deepEqual(refused, []);
  });
}

// Cutting a key would merge two alerts that differ only at the end (long resource names share their start), so a long
// key is shortened with a hash of the whole value (fit_key).
test("two long values that differ only at the end keep two keys", async () => {
  const merged: string[] = [];
  let checked = 0;
  for (const { t, action, field } of rows) {
    for (const fx of t.fixtures) {
      const path = field.split(".");
      const one = withValue(fx.event, path, (text) => text + LONG + "-one"), two = withValue(fx.event, path, (text) => text + LONG + "-two");
      if (!one || !two) continue;
      const [a] = await sentKeys(t, fx, one, action), [b] = await sentKeys(t, fx, two, action);
      if (a === undefined && b === undefined) continue;
      checked++;
      if (a === b) merged.push(`${t.id}: ${field} both sent a key of ${a?.length} characters`);
      break;
    }
  }
  assert.ok(checked >= 8, `only ${checked} keys compared`);
  assert.deepEqual(merged, []);
});
