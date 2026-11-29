// A dry run is how someone first sees a template work, and how they check their own event against it. So every fixture
// that succeeds live must also dry-run without a failed run. A dry run gets no replies, so it may take another branch (a
// lookup's answer is not known); that is not checked here. gallery.test.ts checks that it does not report refusals.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";
import { DIR, packsFor } from "./fixture_run.ts";
import type { Template, Fixture } from "./fixture_run.ts";

/** The engine fills a URL part that would come from a reply with a placeholder, but not a pack action's input, so a
 *  required input read from a lookup is missing and the dry run fails. The template must keep that refusal for live runs. */
const NEEDS_ENGINE: Record<string, string> = { "lost-device-lock: MacBook stolen from a car": "lock_mac needs management_id from the Jamf lookup's reply (core)" };

type Tried = Fixture & { expect?: { status?: string } };

async function dryRun(t: Template, fx: Tried): Promise<string> {
  const app = makeApp({ packsDir: packsFor(t), templatesDir: DIR, dbPath: ":memory:" });
  const secrets = [...t.secrets, ...(t.packs ?? []).flatMap((p) => (JSON.parse(readFileSync(join(DIR, "..", "packs", `${p}.json`), "utf8")) as { secrets?: string[] }).secrets ?? [])];
  for (const n of secrets) app.secrets.set(n, n.endsWith("_URL") ? "https://x.example.test" : "fake-0123456789");
  const r = await app.tryTemplate((t as Template & { id: string }).id, fx.name);
  assert.ok(r.ok, JSON.stringify(r));
  return r.outcome === "succeeded" ? "succeeded" : `${r.outcome}: ${JSON.stringify(r.steps.find((s) => s.status === "failed"))}`;
}

const all = readdirSync(DIR).filter((n) => n.endsWith(".json")).sort().flatMap((f) => {
  const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template;
  return (t.fixtures as Tried[]).filter((fx) => (fx.expect?.status ?? "succeeded") === "succeeded").map((fx) => ({ t, fx, key: `${t.id}: ${fx.name}` }));
});

test("every fixture that succeeds live also dry-runs", async () => {
  const failed: string[] = [];
  let ran = 0;
  for (const { t, fx, key } of all) {
    if (NEEDS_ENGINE[key]) continue;
    ran++;
    const got = await dryRun(t, fx);
    if (got !== "succeeded") failed.push(`${key} -> ${got}`);
  }
  assert.ok(ran > 150, `only ${ran} fixtures`);
  assert.deepEqual(failed, []);
});

for (const [key, why] of Object.entries(NEEDS_ENGINE)) {
  test(`${key} dry-runs`, { todo: why }, async () => {
    const found = all.find((x) => x.key === key);
    assert.ok(found, "the fixture is gone: remove it from NEEDS_ENGINE");
    assert.equal(await dryRun(found.t, found.fx), "succeeded");
  });
}
