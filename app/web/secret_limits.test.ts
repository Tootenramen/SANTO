// Secret limits: what a limit would break is worked out from what really uses the secret.
//   node --disable-warning=ExperimentalWarning --test web/secret_limits.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "81_secret_limits.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const NO_LIMIT_FINDING"), to = src.indexOf("const LIMIT_BADGE");
type Choice = { kind: string; id: string; label: string; uses: boolean };
const { limitState, mentionsSecret, limitChoices, limitBreaks, limitBody, limitWarnings } = vm.runInNewContext(`${src.slice(from, to)}\n({ limitState, mentionsSecret, limitChoices, limitBreaks, limitBody, limitWarnings })`, {}) as {
  limitWarnings: (n: string, lost: Choice[]) => string[];
  limitState: (p: unknown, n: string) => string; mentionsSecret: (v: unknown, n: string) => boolean;
  limitChoices: (n: string, w: unknown[], s: unknown[], p: unknown[]) => Choice[]; limitBreaks: (c: Choice[], p: Set<string>) => Choice[]; limitBody: (c: Choice[], p: Set<string>) => unknown;
};
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test("a secret has no limit only when the security check names it, and nothing is claimed when the check did not run", () => {
  const posture = { checked: ["secrets.scopes"], skipped: [], findings: [{ id: "secrets.unscoped", subjects: ["EDR_TOKEN"] }] };
  assert.equal(limitState(posture, "EDR_TOKEN"), "none");
  assert.equal(limitState(posture, "OTHER"), "set");
  assert.equal(limitState({ checked: ["secrets.scopes"], skipped: [], findings: [] }, "OTHER"), "set");
  assert.equal(limitState(null, "EDR_TOKEN"), "unknown");
  assert.equal(limitState({ checked: [], skipped: [], findings: [] }, "EDR_TOKEN"), "unknown");
  assert.equal(limitState({ checked: ["secrets.scopes"], skipped: [{ id: "secrets.scopes" }], findings: [] }, "EDR_TOKEN"), "unknown");
});

test("a use is the whole name, in either spelling, anywhere inside; a longer name is another secret", () => {
  const step = (v: string) => ({ steps: [{ type: "http", headers: { authorization: v } }] });
  for (const v of ["Bearer {{ secrets.EDR_TOKEN }}", "{{secrets . EDR_TOKEN}}", "{{ secrets['EDR_TOKEN'] }}", '{{ secrets["EDR_TOKEN"] }}']) assert.equal(mentionsSecret(step(v), "EDR_TOKEN"), true, v);
  for (const v of ["{{ secrets.EDR_TOKEN_OLD }}", "{{ mysecrets.EDR_TOKEN }}", "the EDR_TOKEN value", "{{ secrets.OTHER }}"]) assert.equal(mentionsSecret(step(v), "EDR_TOKEN"), false, v);
  assert.equal(mentionsSecret(null, "EDR_TOKEN"), false);
});

const choices = () => limitChoices("EDR_TOKEN",
  [{ id: "wf-a", workflow: { name: "Isolate", steps: [{ url: "x?k={{ secrets.EDR_TOKEN }}" }] } }, { id: "wf-b", workflow: { name: "Other", steps: [] } }],
  [{ id: "src_0123456789abcdef", def: { name: "EDR poll", headers: { a: "{{ secrets.EDR_TOKEN }}" } } }],
  [{ id: "edr", name: "EDR", secrets: ["EDR_TOKEN"] }, { id: "chat", name: "Chat", secrets: ["CHAT_TOKEN"] }]);

test("the choices are every workflow and source, and only the packs that declare the secret", () => {
  assert.deepEqual(plain(choices().map((c) => [c.kind, c.id, c.uses])), [["workflows", "wf-a", true], ["workflows", "wf-b", false], ["workflows", "source:src_0123456789abcdef", true], ["packs", "edr", true]]);
});

test("what uses the secret and is left out is named; what is ticked becomes the request", () => {
  const c = choices();
  const picked = new Set(["workflows wf-b", "packs edr"]);
  assert.deepEqual(plain(limitBreaks(c, picked).map((x) => x.label)), ["Isolate", "EDR poll"]);
  assert.deepEqual(plain(limitBody(c, picked)), { workflows: ["wf-b"], packs: ["edr"] });
  assert.deepEqual(plain(limitBody(c, new Set(["workflows wf-a"]))), { workflows: ["wf-a"] });
  assert.equal(limitBreaks(c, new Set(c.map((x) => x.kind + " " + x.id))).length, 0);
});

test("a pack left out is not said to break a ticked workflow: the server accepts the pack or the workflow", () => {
  const c = choices();
  assert.deepEqual(plain(limitWarnings("EDR_TOKEN", limitBreaks(c, new Set(["workflows wf-a", "workflows source:src_0123456789abcdef"])))),
    ["These packs read EDR_TOKEN and are not ticked: EDR. Their actions can then use it only inside a workflow that is ticked."]);
  assert.deepEqual(plain(limitWarnings("EDR_TOKEN", limitBreaks(c, new Set(["packs edr", "workflows wf-a"])))), ["These use EDR_TOKEN and would stop being able to: EDR poll."]);
  assert.equal(limitWarnings("EDR_TOKEN", []).length, 0);
});
