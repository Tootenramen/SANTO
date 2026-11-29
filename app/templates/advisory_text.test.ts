// A Dependabot alert can come with `first_patched_version: null` (GitHub client libraries type it as nullable). The issue
// is still wanted, and it must say that the alert names no fix, not end in "Patched in .".
// Not tried against GitHub.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Event = { alert: { security_vulnerability: { first_patched_version: unknown } } };

async function issueBody(patched: unknown): Promise<string> {
  const t = JSON.parse(readFileSync(join(DIR, "dependency-advisory.json"), "utf8")) as Template;
  const fx = t.fixtures.find((f) => f.name === "critical advisory in prod")!;
  const event = structuredClone(fx.event) as Event;
  event.alert.security_vulnerability.first_patched_version = patched;
  const sent: { url: string; body: string }[] = [];
  await outcome(t, fx, event, sent);
  const issues = sent.filter((r) => new URL(r.url).host === "api.github.com");
  assert.equal(issues.length, 1, "one issue");
  return (JSON.parse(issues[0]!.body) as { body: string }).body;
}

test("dependency-advisory: the issue names the patched version when the alert has one", async () => {
  assert.equal(await issueBody({ identifier: "4.2.1" }), "Remote code execution in template parser. Patched version: 4.2.1.");
});

test("dependency-advisory: with no patched version the issue says the alert names none", async () => {
  assert.equal(await issueBody(null), "Remote code execution in template parser. Patched version: none named in the alert.");
});
