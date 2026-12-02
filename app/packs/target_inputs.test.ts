// A required text input is what an action acts on or looks up. SANTO refuses blank text for an input that asks for at
// least one character (server/packs/schema.ts blankInputs), so every required text input of every shipped pack asks,
// or has a format, pattern or list of allowed values that refuses a blank by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { blankInputs, validate, type Schema } from "../server/packs/schema.ts";

const DIR = dirname(fileURLToPath(import.meta.url));
type Action = { input_schema?: { required?: string[]; properties?: Record<string, Schema> } };
const packs = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()
  .map((f) => ({ id: f.slice(0, -5), actions: (JSON.parse(readFileSync(join(DIR, f), "utf8")) as { actions: Record<string, Action> }).actions }));
/** A space, a zero-width space and a tab. */
const NOTHING = String.fromCharCode(32, 0x200b, 9);

test("every required text input of every pack action refuses blank text", () => {
  const open: string[] = [];
  let checked = 0;
  for (const pack of packs) {
    for (const [name, action] of Object.entries(pack.actions)) {
      for (const key of action.input_schema?.required ?? []) {
        const prop = action.input_schema!.properties?.[key] as Schema | undefined;
        if (prop?.type !== "string") continue;
        checked++;
        const one = { type: "object", properties: { [key]: prop } } as Schema;
        const given = { [key]: NOTHING };
        if (!blankInputs(given, one).length && !validate(given, one).length) open.push(`${pack.id}.${name} ${key}`);
      }
    }
  }
  assert.ok(checked >= 100, `only ${checked} required text inputs found`);
  assert.deepEqual(open, []);
});
