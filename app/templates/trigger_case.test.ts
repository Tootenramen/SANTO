// A run that never starts leaves nothing to see: no case, no card, no failed run. Okta writes a sign-in result as
// "SUCCESS" and a trigger that asked for 'success' started nothing. Rule: a text value that a start condition reads is
// written in capitals, and the run does exactly what it did before. The only exceptions are a vendor's own constants,
// listed below by name, so a new exact comparison has to be added there on purpose.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

/** Fields compared exactly: each is a fixed value in one vendor's webhook or log, under that vendor's field name. */
const VENDOR_CONSTANTS: Record<string, string[]> = {
  "cloud-admin-grant": ["eventName"], // AWS CloudTrail
  "cloud-audit-disabled": ["eventName"],
  "cloud-root-login": ["eventName", "userIdentity.type"],
  "serverless-function-backdoor": ["eventName"],
  "dependency-advisory": ["action"], // GitHub webhook
  "github-secret-leak": ["action"],
  "idp-federation-trust-added": ["action"],
  "mailbox-forwarding-rule": ["operation"], // Microsoft 365 audit log
  "oauth-consent-review": ["operation"],
  "new-admin-unticketed": ["eventType", "role"], // Okta System Log event type; the role name is compared with it
  "token-replay": ["riskEventType"], // Microsoft Graph risk detection
  "workspace-suspicious-login": ["event_name"], // Google Workspace Reports API
};

type Loaded = Template & { workflow: { trigger: { when?: string } } };
/** The fields a start condition compares with fixed text: `x == 'y'`, `startswith(x, 'y')`, folded or not. */
const COMPARED = [/event\.body\.([A-Za-z0-9_.]+)\)?\s*==\s*'[^']+'/g, /startswith\((?:lower\(|upper\()?event\.body\.([A-Za-z0-9_.]+)\)?,\s*'/g];
const fieldsCompared = (when: string) => [...new Set(COMPARED.flatMap((re) => [...when.matchAll(re)].map((m) => m[1]!)))];

const SPELLINGS: [string, (v: string) => string][] = [["capitals", (v) => v.toUpperCase()], ["lower case", (v) => v.toLowerCase()]];

/** The event with one field respelled, or null when it is not text that the spelling would change. */
function respelled(event: unknown, field: string, change: (v: string) => string): unknown {
  const copy = structuredClone(event), path = field.split(".");
  const at = path.slice(0, -1).reduce((x, k) => (x as Record<string, unknown> | undefined)?.[k], copy as unknown) as Record<string, unknown> | undefined;
  const v = at?.[path.at(-1)!];
  if (typeof v !== "string" || change(v) === v) return null;
  at![path.at(-1)!] = change(v);
  return copy;
}

const templates = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as Loaded);

const checked = templates.flatMap((t) => {
  const fields = fieldsCompared(t.workflow.trigger.when ?? "").filter((f) => !VENDOR_CONSTANTS[t.id]?.includes(f));
  return fields.length ? [{ t, fields }] : [];
});

for (const { t, fields } of checked) {
  test(`${t.id}: how a source capitalizes a value the start condition compares changes nothing`, async () => {
    const wrong: string[] = [];
    let tried = 0;
    for (const fx of t.fixtures) {
      const base = await outcome(t, fx, fx.event);
      if (base === "no run") continue;
      for (const field of fields) {
        for (const [how, change] of SPELLINGS) {
          const event = respelled(fx.event, field, change);
          if (!event) continue;
          tried++;
          const now = await outcome(t, fx, event);
          if (now !== base) wrong.push(`${fx.name}: ${field} in ${how}
  was ${base}
  now ${now}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
    assert.ok(tried > 0, "no fixture sends a field the start condition compares");
  });
}

// If the patterns above stopped matching, there would be no tests and nothing would fail.
test("the rule still finds the start conditions that compare text", () => {
  const ids = checked.map((c) => c.t.id);
  for (const id of ["anonymizer-sign-in", "lsass-memory-access", "vulnerability-triage", "employee-offboarding"]) assert.ok(ids.includes(id), id);
});

test("every listed vendor constant is still read by that template's start condition", () => {
  for (const [id, fields] of Object.entries(VENDOR_CONSTANTS)) {
    const t = templates.find((x) => x.id === id);
    assert.ok(t, id);
    const read = JSON.stringify(t.workflow);
    for (const f of fields) assert.ok(read.includes(`event.body.${f}`), `${id}: ${f}`);
  }
});
