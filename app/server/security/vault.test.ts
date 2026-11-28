// SEC-4 tests (security lane): AAD-bound sealing, scopes, rotation with grace (including mid-run), usage audit, re-key.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { openDb, Audit } from "../store/db.ts";
import { seal, open } from "./secrets.ts";
import { Vault, SecretError } from "./vault.ts";

function setup() {
  const db = openDb(join(mkdtempSync(join(tmpdir(), "santo-vault-")), "v.db"));
  const audit = new Audit(db);
  let t = 1_800_000_000_000;
  const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const key = randomBytes(32);
  return { db, audit, clock, key, vault: new Vault(db, key, audit, clock.now) };
}
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof SecretError ? e.code : `other:${(e as Error).message}`; } };
const WF = { workflow: "phish-triage" };

test("seal: AAD binds a ciphertext to its context; v1 stays readable; truncated tags are refused", () => {
  const k = randomBytes(32);
  const s = seal(k, "tok", "santo.secret/1|SLACK|1");
  assert.match(s, /^v2\./);
  assert.equal(open(k, s, "santo.secret/1|SLACK|1"), "tok");
  assert.throws(() => open(k, s, "santo.secret/1|OTHER|1"));
  assert.throws(() => open(k, s), /does not match the context/);
  const v1 = seal(k, "legacy");
  assert.equal(open(k, v1), "legacy");
  assert.throws(() => open(k, v1, "ctx"), /does not match the context/);
  const [v, iv, tag, ct] = s.split(".");
  const short = [v, iv, Buffer.from(tag!, "base64url").subarray(0, 4).toString("base64url"), ct].join(".");
  assert.throws(() => open(k, short, "santo.secret/1|SLACK|1"), /bad sealed value/);
});

test("vault: a ciphertext swapped into another secret's row does not open", () => {
  const { db, vault } = setup();
  vault.set("HIGH_VALUE", "prod-admin-token");
  vault.set("LOW_VALUE", "sandbox-token");
  const hv = (db.prepare("SELECT sealed FROM vault WHERE name='HIGH_VALUE'").get() as { sealed: string }).sealed;
  db.prepare("UPDATE vault SET sealed=? WHERE name='LOW_VALUE'").run(hv);
  assert.throws(() => vault.get("LOW_VALUE", WF));
});

test("vault: scopes restrict which workflow or pack may use a secret; denials and uses are audited without values", () => {
  const { vault, audit } = setup();
  vault.set("SLACK_TOKEN", "xoxb-SECRET-VALUE", { packs: ["slack"], workflows: ["notify"] });
  assert.equal(vault.get("SLACK_TOKEN", { pack: "slack" }).value, "xoxb-SECRET-VALUE");
  assert.equal(vault.get("SLACK_TOKEN", { workflow: "notify" }).value, "xoxb-SECRET-VALUE");
  assert.equal(code(() => vault.get("SLACK_TOKEN", { pack: "jira" })), "out_of_scope");
  assert.equal(code(() => vault.get("SLACK_TOKEN", { workflow: "other" })), "out_of_scope");
  assert.equal(code(() => vault.get("SLACK_TOKEN", {})), "out_of_scope");
  vault.set("OPEN", "v");
  assert.equal(vault.get("OPEN", {}).value, "v", "unscoped secrets stay usable by any consumer");
  vault.setScopes("OPEN", { workflows: ["only-me"] });
  assert.equal(code(() => vault.get("OPEN", WF)), "out_of_scope");
  const rows = audit.db.prepare("SELECT action, data_json FROM audit").all() as { action: string; data_json: string }[];
  assert.equal(rows.filter((r) => r.action === "secret.used").length, 3);
  assert.equal(rows.filter((r) => r.action === "secret.denied").length, 4);
  assert.equal(rows.some((r) => r.data_json.includes("SECRET-VALUE")), false, "no value in the audit");
  assert.equal(audit.verify().ok, true);
});

test("vault: rotation mid-run - new steps get the new value, the old version opens only inside its grace window", () => {
  const { vault, clock } = setup();
  vault.set("API_KEY", "old-key");
  const step1 = vault.get("API_KEY", WF); // a run's first step pins what it used
  assert.deepEqual(step1, { value: "old-key", version: 1 });
  assert.deepEqual(vault.rotate("API_KEY", "new-key", 60_000), { version: 2 });
  assert.deepEqual(vault.get("API_KEY", WF), { value: "new-key", version: 2 }, "the run's next step sees the new key");
  assert.equal(vault.getVersion("API_KEY", 1, WF), "old-key", "in-flight retry of step 1 still works during grace");
  assert.equal(vault.list()[0]!.in_grace, 1);
  clock.advance(60_000);
  assert.equal(code(() => vault.getVersion("API_KEY", 1, WF)), "expired");
  assert.equal(vault.list()[0]!.in_grace, 0, "wiped after grace");
  assert.equal(vault.getVersion("API_KEY", 2, WF), "new-key");
});

test("vault: set without grace wipes the old version at once; rotation keeps scopes; grace is capped", () => {
  const { vault, db } = setup();
  vault.set("K", "a", { workflows: ["phish-triage"] });
  vault.set("K", "b");
  assert.equal(code(() => vault.getVersion("K", 1, WF)), "expired");
  assert.equal((db.prepare("SELECT sealed FROM vault WHERE name='K' AND version=1").get() as { sealed: string | null }).sealed, null);
  vault.rotate("K", "c", 10 * 365 * 24 * 3600_000);
  const g = db.prepare("SELECT grace_until - retired_at AS g FROM vault WHERE name='K' AND version=2").get() as { g: number };
  assert.equal(g.g, 7 * 24 * 3600_000);
  assert.equal(code(() => vault.get("K", { workflow: "elsewhere" })), "out_of_scope", "scopes survive set and rotate");
  assert.equal(code(() => vault.rotate("NOPE", "x", 0)), "not_found");
});

test("vault: list never returns values; delete wipes every version", () => {
  const { vault, db } = setup();
  vault.set("A", "value-a-123");
  vault.rotate("A", "value-a-456", 60_000);
  assert.equal(JSON.stringify(vault.list()).includes("value-a"), false);
  vault.delete("A");
  assert.equal(code(() => vault.get("A", WF)), "not_found");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM vault WHERE sealed IS NOT NULL").get() as { n: number }).n, 0);
});

test("vault: master-key re-seal - every live version moves to the new key, the old key no longer opens them", () => {
  const { vault, db, key, clock, audit } = setup();
  vault.set("A", "alpha");
  vault.set("B", "bravo", { packs: ["p"] });
  vault.rotate("A", "alpha2", 60_000);
  const k2 = randomBytes(32);
  assert.deepEqual(vault.rekey(k2), { resealed: 3 });
  assert.equal(vault.get("A", WF).value, "alpha2");
  assert.equal(vault.getVersion("A", 1, WF), "alpha", "in-grace version re-sealed too");
  assert.equal(vault.get("B", { pack: "p" }).value, "bravo");
  const raw = (db.prepare("SELECT sealed FROM vault WHERE name='B'").get() as { sealed: string }).sealed;
  assert.throws(() => open(key, raw, "santo.secret/1|B|1"), "old key is useless now");
  assert.equal(new Vault(db, k2, audit, clock.now).get("B", { pack: "p" }).value, "bravo", "a fresh process with the new key reads it");
  assert.equal(code(() => vault.rekey(Buffer.alloc(16))), "invalid");
});

test("vault: a failed re-key changes nothing (all-or-nothing)", () => {
  const { vault, db, key, audit, clock } = setup();
  vault.set("A", "alpha");
  vault.set("B", "bravo");
  db.prepare("UPDATE vault SET sealed=? WHERE name='B'").run(seal(randomBytes(32), "x", "santo.secret/1|B|1")); // corrupt one row
  const before = db.prepare("SELECT name, sealed FROM vault ORDER BY name").all();
  assert.throws(() => vault.rekey(randomBytes(32)));
  assert.deepEqual(db.prepare("SELECT name, sealed FROM vault ORDER BY name").all(), before);
  assert.equal(new Vault(db, key, audit, clock.now).get("A", WF).value, "alpha", "old key still works");
});

test("vault: input validation", () => {
  const { vault } = setup();
  assert.equal(code(() => vault.set("bad name", "v")), "invalid");
  assert.equal(code(() => vault.set("OK", "")), "invalid");
  assert.equal(code(() => vault.set("OK", "x".repeat(16_385))), "invalid");
  assert.equal(code(() => vault.set("OK", "v", { packs: ["../evil"] })), "invalid");
  assert.equal(code(() => vault.set("OK", "v", { workflows: "notify" as unknown as string[] })), "invalid");
  assert.equal(code(() => vault.setScopes("MISSING", null)), "not_found");
});
