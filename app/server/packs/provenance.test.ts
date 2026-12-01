// A7 wiring: the pack loader enforces provenance (server/security/packsign.ts). A signed pack must verify against the operator
// trust list and its pinned key; tampered, foreign-key and re-keyed packs are refused; unsigned packs load only when allowed.
// A9 wiring: GET /api/audit/export returns the signed export, which the standalone verifier accepts.
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, startAdmin, tmp } from "../../tests/helpers.ts";
import { newPublisherKey, signPack } from "../security/packsign.ts";
import { verifyExport } from "../../verifier/verify-audit.ts";
import { loadAuditKey } from "../security/auditexport.ts";

const pack = (id: string, extra: Record<string, unknown> = {}) => JSON.stringify({ id, name: id, version: "1", egress_hosts: ["api.example.com"], actions: { ping: { input_schema: { type: "object" }, http: { url: "https://api.example.com/ping" } } }, ...extra });

test("pack provenance: trusted loads and pins; tampered, unknown publisher and key change are refused; unsigned per policy", () => {
  const dataDir = tmp(), packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
  const acme = newPublisherKey(), evil = newPublisherKey();
  writeFileSync(join(dataDir, "pack_trust.json"), JSON.stringify({ publishers: { acme: [acme.pub] } }));
  const put = (file: string, raw: string, sig?: object) => { writeFileSync(join(packsDir, file), raw); if (sig) writeFileSync(join(packsDir, `${file}.sig`), JSON.stringify(sig)); };
  put("good.json", pack("good"), signPack(pack("good"), acme.privatePem, "acme"));
  put("tampered.json", pack("tampered", { egress_hosts: ["evil.example.net"] }), signPack(pack("tampered"), acme.privatePem, "acme"));
  put("foreign.json", pack("foreign"), signPack(pack("foreign"), evil.privatePem, "evil"));
  put("plain.json", pack("plain"));
  const app = makeApp({ dataDir, packsDir });
  const byFile = Object.fromEntries(app.packs.errors.map((e) => [e.file, e.errors.join(" ")]));
  assert.match(byFile["tampered.json"]!, /provenance bad_signature/);
  assert.match(byFile["foreign.json"]!, /provenance unknown_publisher/);
  assert.deepEqual(app.packs.list().map((p) => `${p.id}:${p.provenance?.status}`).sort(), ["good:trusted", "plain:unsigned"]);
  assert.deepEqual(JSON.parse(readFileSync(join(dataDir, "pack_pins.json"), "utf8")), { good: acme.kid }, "pinned on first trusted load");
  // The same publisher name re-signs with a new (trusted) key: refused until an operator re-pins.
  const acme2 = newPublisherKey();
  writeFileSync(join(dataDir, "pack_trust.json"), JSON.stringify({ publishers: { acme: [acme.pub, acme2.pub] } }));
  put("good.json", pack("good"), signPack(pack("good"), acme2.privatePem, "acme"));
  const app2 = makeApp({ dataDir, packsDir });
  assert.match(app2.packs.errors.find((e) => e.file === "good.json")!.errors.join(), /provenance key_changed/);
  // Unsigned packs refused when the operator disallows them.
  const app3 = makeApp({ dataDir: tmp(), packsDir, allowUnsignedPacks: false });
  assert.match(app3.packs.errors.find((e) => e.file === "plain.json")!.errors.join(), /provenance unsigned/);
  assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='packs.pinned'").get());
  assert.equal(existsSync(join(dataDir, "pack_pins.json")), true);
});

test("GET /api/audit/export: signed export the standalone verifier accepts; the export itself is audited", async () => {
  const dataDir = tmp();
  const app = makeApp({ dataDir });
  app.createHook({ name: "h", auth: "none" });
  const admin = await startAdmin(app, "boot");
  try {
    const r = await fetch(`${admin.url}/api/audit/export`, { headers: { authorization: "Bearer boot" } });
    assert.equal(r.status, 200);
    const text = await r.text();
    const v = verifyExport(text, loadAuditKey(dataDir).pub);
    assert.equal(v.ok, true, JSON.stringify(v.checks.filter((c) => !c.ok)));
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='audit.exported'").get());
  } finally { await admin.close(); }
});

test("re-pin (admin, audited) loads a pack whose key legitimately changed; pack detail carries the review summary", async () => {
  const dataDir = tmp(), packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
  const k1 = newPublisherKey(), k2 = newPublisherKey();
  writeFileSync(join(dataDir, "pack_trust.json"), JSON.stringify({ publishers: { acme: [k1.pub, k2.pub] } }));
  const raw = pack("good", { actions: { ping: { input_schema: { type: "object" }, http: { url: "https://api.example.com/ping" } }, wipe: { input_schema: { type: "object" }, http: { method: "DELETE", url: "https://api.example.com/x" } } } });
  writeFileSync(join(packsDir, "good.json"), raw);
  writeFileSync(join(packsDir, "good.json.sig"), JSON.stringify(signPack(raw, k1.privatePem, "acme")));
  makeApp({ dataDir, packsDir }); // pins k1
  writeFileSync(join(packsDir, "good.json.sig"), JSON.stringify(signPack(raw, k2.privatePem, "acme")));
  const app = makeApp({ dataDir, packsDir });
  assert.equal(app.packs.byId.has("good"), false);
  const admin = await startAdmin(app, "boot");
  try {
    const H = { authorization: "Bearer boot", "content-type": "application/json" };
    const r = (await (await fetch(`${admin.url}/api/packs/good/repin`, { method: "POST", headers: H, body: JSON.stringify({ kid: k2.kid }) })).json()) as { loaded: boolean };
    assert.equal(r.loaded, true);
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='pack.repinned'").get());
    const d = (await (await fetch(`${admin.url}/api/packs/good`, { headers: H })).json()) as { summary: { provenance: string; ungated_write_actions: string[]; egress_hosts: string[] } };
    assert.deepEqual({ p: d.summary.provenance, w: d.summary.ungated_write_actions, e: d.summary.egress_hosts }, { p: "trusted", w: ["wipe"], e: ["api.example.com"] });
    assert.equal((await fetch(`${admin.url}/api/packs/good/repin`, { method: "POST", headers: H, body: JSON.stringify({ kid: "nothex" }) })).status, 400);
  } finally { await admin.close(); }
});
