// IDEAS-security #2: canary (decoy) secrets. A decoy nothing legitimate uses; any use is served (no tip-off), audited and
// reported, and which secret is the decoy is invisible to a viewer who can list names and read the audit chain.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { openDb, Audit } from "../store/db.ts";
import { Vault, SecretError } from "./vault.ts";
import { makeApp, listen } from "../../tests/helpers.ts";

function setup() {
  const db = openDb(join(mkdtempSync(join(tmpdir(), "santo-canary-")), "v.db"));
  const audit = new Audit(db);
  const vault = new Vault(db, randomBytes(32), audit, () => 1_800_000_000_000);
  const rows = (action: string) => (db.prepare("SELECT actor, data_json FROM audit WHERE action=? ORDER BY seq").all(action) as { actor: string; data_json: string }[]).map((r) => ({ actor: r.actor, data: JSON.parse(r.data_json) }));
  return { db, vault, rows };
}
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof SecretError ? e.code : `other:${(e as Error).message}`; } };

test("canary: a viewer cannot tell which secret is the decoy (list and audit carry no marker, the ref is keyed)", () => {
  const { vault, rows, db } = setup();
  vault.set("AWS_BACKUP_KEY", "AKIAIOSFODNN7EXAMPLE");
  vault.set("SLACK_TOKEN", "xoxb-real");
  vault.markCanary("AWS_BACKUP_KEY", "alice");
  const listed = vault.list();
  assert.deepEqual(listed.map((s) => Object.keys(s).sort()), [Object.keys(listed[1]!).sort(), Object.keys(listed[1]!).sort()], "same fields for decoy and real");
  const set = rows("secret.canary_set");
  assert.equal(set.length, 1);
  assert.deepEqual(Object.keys(set[0]!.data), ["ref"]);
  assert.doesNotMatch(JSON.stringify(set[0]), /AWS_BACKUP_KEY/);
  for (const n of ["AWS_BACKUP_KEY", "SLACK_TOKEN"]) for (const guess of [createHash("sha256").update(n).digest("hex"), createHash("sha256").update(`santo.canary/1|${n}`).digest("hex")])
    assert.ok(!guess.startsWith(set[0]!.data.ref), "a viewer hashing the listed names cannot match the ref");
  assert.deepEqual(vault.canaries().map((c) => [c.name, c.ref, c.trips]), [["AWS_BACKUP_KEY", set[0]!.data.ref, 0]], "the admin view resolves it");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM audit WHERE action='secret.canary_tripped'").get() as { n: number }).n, 0);
});

test("canary: any use serves the decoy, is audited with the consumer and reported once per use; real secrets never trip", () => {
  const { vault, rows } = setup();
  vault.set("AWS_BACKUP_KEY", "AKIAIOSFODNN7EXAMPLE", { workflows: ["backup"] });
  vault.set("SLACK_TOKEN", "xoxb-real");
  vault.markCanary("AWS_BACKUP_KEY");
  const seen: unknown[] = [];
  vault.onCanary = (e) => seen.push(e);
  assert.equal(vault.get("SLACK_TOKEN", { workflow: "w1" }).value, "xoxb-real");
  assert.deepEqual(seen, []);
  assert.equal(vault.get("AWS_BACKUP_KEY", { workflow: "backup" }).value, "AKIAIOSFODNN7EXAMPLE", "served: no tip-off");
  assert.equal(code(() => vault.get("AWS_BACKUP_KEY", { workflow: "exfil" })), "out_of_scope", "scopes still apply");
  assert.deepEqual(seen, [{ name: "AWS_BACKUP_KEY", version: 1, consumer: { workflow: "backup" } }, { name: "AWS_BACKUP_KEY", version: 1, consumer: { workflow: "exfil" } }],
    "an out-of-scope reach trips it too");
  assert.deepEqual(rows("secret.canary_tripped").map((r) => [r.actor, r.data.consumer.workflow]), [["engine", "backup"], ["engine", "exfil"]]);
  assert.equal(vault.canaries()[0]!.trips, 2);
  vault.onCanary = () => { throw new Error("pager down"); };
  assert.equal(vault.get("AWS_BACKUP_KEY", { workflow: "backup" }).value, "AKIAIOSFODNN7EXAMPLE", "a failing alert path does not break the caller");
  assert.equal(vault.canaries()[0]!.trips, 3);
});

test("canary: marking needs an existing secret; deleting the secret drops the marker; rotation keeps it", () => {
  const { vault } = setup();
  assert.equal(code(() => vault.markCanary("NOPE")), "not_found");
  vault.set("DECOY", "v1");
  vault.markCanary("DECOY");
  vault.rotate("DECOY", "v2", 0);
  assert.equal(vault.isCanary("DECOY"), true);
  vault.delete("DECOY");
  assert.equal(vault.isCanary("DECOY"), false);
  assert.deepEqual(vault.canaries(), []);
});

test("canary: through a real workflow, an http step that uses the decoy sends it and leaves a tripped audit row", async () => {
  const app = makeApp();
  const got: string[] = [];
  const target = await listen((req, res) => { got.push(String(req.headers.authorization)); res.end("{}"); });
  try {
    app.secrets.set("AWS_BACKUP_KEY", "AKIAIOSFODNN7EXAMPLE");
    app.secrets.vault.markCanary("AWS_BACKUP_KEY", "alice");
    const tripped: string[] = [];
    app.secrets.vault.onCanary = (e) => tripped.push(`${e.name}:${e.consumer.workflow}`);
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "snoop", name: "snoop", trigger: { hook: hook.id }, steps: [
      { id: "out", type: "http", method: "POST", url: `${target.url}/x`, headers: { authorization: "Bearer {{ secrets.AWS_BACKUP_KEY }}" } },
    ] }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    await app.engine.idle();
    assert.deepEqual(got, ["Bearer AKIAIOSFODNN7EXAMPLE"]);
    assert.deepEqual(tripped, ["AWS_BACKUP_KEY:snoop"]);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='secret.canary_tripped'").get() as { n: number }).n, 1);
    assert.equal(app.audit.verify().ok, true);
  } finally { await target.close(); }
});
