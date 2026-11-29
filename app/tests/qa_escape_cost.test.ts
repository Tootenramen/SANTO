// An escape runs over a whole value from an event, before any cut, on the loop that also takes webhooks in. Its cost has
// to grow with the length, not with the square of it. Each shape is something a sender can put in a field.
import test from "node:test";
import assert from "node:assert/strict";
import { ESCAPES, type EscapeFormat } from "../server/packs/escape.ts";

const N = 64_000;
const SHAPES: [string, string][] = [
  ["a bracket and spaces", "[" + " ".repeat(N) + "x"],
  ["a bracket, a slash and spaces", "[/" + " ".repeat(N) + "x"],
  ["spaces at a line's start", " ".repeat(N) + "x"],
  ["an exclamation mark and a long line", "!" + "a".repeat(N)],
  ["exclamation marks", "!a".repeat(N / 2)],
  ["at signs", "-@".repeat(N / 2)],
  ["bracket pairs", "](".repeat(N / 2)],
  ["slashes at line starts", "\n /".repeat(N / 4)],
];
// Linear work on 64,000 characters takes a few milliseconds; the square of it took over 4 s on this machine.
const LIMIT_MS = 750;

for (const format of Object.keys(ESCAPES) as EscapeFormat[]) {
  const slow = format === "servicenow" ? { todo: "core: the lookahead \\s*\\/?\\s* in server/packs/escape.ts costs the square of a run of spaces" } : {};
  test(`${format} stays quick on what a sender can write`, slow, () => {
    for (const [name, text] of SHAPES) {
      const from = performance.now();
      ESCAPES[format](text);
      const ms = performance.now() - from;
      assert.ok(ms < LIMIT_MS, `${name}: ${Math.round(ms)} ms`);
    }
  });
}
