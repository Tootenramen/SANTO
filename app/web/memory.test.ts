// Confirmed facts on screen: the role list follows the kind of thing, and nothing free-form can be sent as a role.
//   node --disable-warning=ExperimentalWarning --test web/memory.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { ROLES, newFact } from "../server/ai/memory.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "81_memory.js"), "utf8").replace(/\r\n/g, "\n");
const slice = (a: string, b: string) => src.slice(src.indexOf(a), src.indexOf(b));
const { SUBJECTS, FACT_DAYS_MAX, rolesFor, factError } = vm.runInNewContext(
  `${slice("const SUBJECTS", "// The notes the server")}\n${slice("const rolesFor", "function memoryCard")}\n({ SUBJECTS, FACT_DAYS_MAX, rolesFor, factError })`, {}) as {
  SUBJECTS: [string, string, string][]; FACT_DAYS_MAX: number;
  rolesFor: (r: typeof ROLES, s: string) => [string, unknown][]; factError: (e: unknown) => string;
};

test("every kind the form offers is one the server accepts, with its example and at least one role", () => {
  assert.equal(SUBJECTS.length, 4);
  for (const [subject, , example] of SUBJECTS) {
    const roles = rolesFor(ROLES, subject);
    assert.ok(roles.length > 0, subject);
    for (const [role] of roles) {
      const made = newFact({ subject, value: example, role, days: FACT_DAYS_MAX }, { user: "ada" }, 1_000);
      assert.ok("fact" in made, `${subject} ${role}: ${JSON.stringify(made)}`);
    }
  }
  assert.ok("error" in newFact({ subject: "host", value: "backup-01", role: "backup-server", days: FACT_DAYS_MAX + 1 }, { user: "ada" }, 1_000));
});

test("a refusal is said in words: the server's own, or why a token cannot confirm", () => {
  assert.match(factError({ body: { error: "human_session_required" }, message: "x" }), /sign in with your own account/);
  assert.equal(factError({ body: { error: "invalid", detail: "that is not a host name" }, message: "invalid" }), "that is not a host name");
  assert.equal(factError({ message: "offline" }), "offline");
});

const found = vm.runInNewContext(`${slice("const FACTS_SHOWN", "function memoryCard")}\n({ factsMatching, factsCountText })`, {}) as {
  factsMatching: (f: { value: string; role: string; confirmed_by: string }[], r: typeof ROLES, q: string) => { value: string }[];
  factsCountText: (shown: number, matched: number, total: number) => string;
};

test("a fact is found by its name, by what it is in words, or by who confirmed it, with every word needed", () => {
  const facts = [{ value: "backup-01", role: "backup-server", confirmed_by: "alex" }, { value: "DC-07", role: "domain-controller", confirmed_by: "sam" }];
  const names = (q: string) => JSON.parse(JSON.stringify(found.factsMatching(facts, ROLES, q).map((f) => f.value)));
  assert.deepEqual(names("  "), ["backup-01", "DC-07"]);
  assert.deepEqual(names("dc-07"), ["DC-07"]);
  assert.deepEqual(names(ROLES["domain-controller"].label.toUpperCase()), ["DC-07"]);
  assert.deepEqual(names("backup alex"), ["backup-01"]);
  assert.deepEqual(names("backup sam"), []);
});

test("the count says what is not on screen", () => {
  assert.equal(found.factsCountText(8, 300, 300), "Showing 8 of 300, newest first.");
  assert.equal(found.factsCountText(8, 20, 300), "Showing 8 of 20 that match (of 300), newest first.");
  assert.equal(found.factsCountText(3, 3, 300), "3 of 300 match.");
  assert.equal(found.factsCountText(300, 300, 300), "All 300, newest first.");
  assert.equal(found.factsCountText(0, 0, 300), "None of the 300 matches.");
});
