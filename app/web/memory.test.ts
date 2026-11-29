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
