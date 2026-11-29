// An exemption says "this one is fine, do nothing", so whoever can shape the string it reads can ask for it. Each row takes a
// fixture that ends in a case or a question and gives the exempted field a value that only LOOKS exempt: the run must still
// end in a case or a question. The real exempt values are covered by the templates' own fixtures.
// Not covered: prefixes that are a template's stated policy (sandbox-, jump-, svc-scan), which trust whoever names things.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

const ROWS: [string, string, string, unknown[]][] = [
  // template, fixture that must act, event.body field, values that only look exempt
  ["dlp-large-upload", "personal cloud drive, 4 GB", "destination", ["drop.evil.test/a.corp.example", "drop.evil.test?x=a.corp.example", "drop.evil.test#a.corp.example"]],
  ["phishing-url-block", "credential-harvest domain", "domain", ["login.evil.test/sso.example.com", "login.evil.test?u=sso.example.com", "login.evil.test#.example.com"]],
  ["public-storage-bucket", "reports bucket made public", "tags", ["not-public-website", "public-website-removed", ["not-public-website"]]],
];

for (const [id, name, field, values] of ROWS) {
  test(`${id}: a ${field} that only looks exempt is not exempt`, async () => {
    const t = JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as Template;
    const fx = t.fixtures.find((f) => f.name === name)!;
    for (const value of values) {
      const o = await outcome(t, fx, { ...(fx.event as object), [field]: value });
      assert.notEqual(o, "no run", JSON.stringify(value));
      const r = JSON.parse(o) as { cases: string[]; cards: string[] };
      assert.ok(r.cases.length > 0 || r.cards.length > 0, `${field} ${JSON.stringify(value)} was treated as exempt: ${o}`);
    }
  });
}
