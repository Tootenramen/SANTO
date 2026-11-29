// Redaction runs over the whole event, on the loop the webhook listener shares: a rule that costs the square of the
// length lets one event stop SANTO. Every shape here is a run that some rule could start again inside.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pseudonymize } from "./redact.ts";

const UNITS = [
  // A name that may go on through an apostrophe must not start again after one (quality, on abf00a9).
  "a.'", "a-'", ".'", "a_'", "a%'", "a+'", "ñ.'", "a''", "''", "a#", "a#EXT#'", "'a", "a'.",
  // Something matched right after a "[", with no "]" to come.
  "[10.0.0.1 ", "[a@bc.de ", "[token: abcdefgh ", "[",
  "-----BEGIN PRIVATE KEY----", "-BEGIN PRIVATE KEY-", "basic ", "basic QUFB ", "{ ", '{"a"', "\\n", "\\\\n", "\\\\\\\\",
];

test("every shape costs in proportion to its length, as plain text and inside JSON", () => {
  for (const unit of UNITS) {
    for (const lead of ["=", '{"a":"']) {
      const text = lead + unit.repeat(Math.ceil(262_144 / unit.length));
      const t0 = performance.now();
      pseudonymize(text, "salt");
      const ms = performance.now() - t0;
      assert.ok(ms < 1500, `${JSON.stringify(unit)} after ${JSON.stringify(lead)}: ${Math.round(ms)} ms for ${text.length} characters`);
    }
  }
});
