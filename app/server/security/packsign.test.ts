// SEC-11 tests (security lane): detached pack signatures, publisher trust, key pinning, unsigned policy, review summary.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { newPublisherKey, signPack, checkPack, mayLoad, pin, repin, packSummary } from "./packsign.ts";
import type { TrustFile } from "./packsign.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const raw = readFileSync(join(ROOT, "packs", "abuseipdb.json"));
const acme = newPublisherKey();
const trust: TrustFile = { publishers: { acme: [acme.pub] } };

test("packsign: a signed pack from a trusted publisher loads and is pinned on first use", () => {
  const sig = JSON.stringify(signPack(raw, acme.privatePem, "acme"));
  const p = checkPack(raw, sig, trust, {});
  assert.equal(p.status, "trusted");
  assert.equal(p.pack_id, "abuseipdb");
  assert.equal(p.kid, acme.kid);
  assert.equal(mayLoad(p), true);
  const { pins, changed } = pin({}, p);
  assert.deepEqual([pins, changed], [{ abuseipdb: acme.kid }, true]);
  assert.equal(pin(pins, p).changed, false, "already pinned");
  assert.equal(checkPack(raw, sig, trust, pins).status, "trusted");
});

test("packsign: tampering, foreign keys, moved signatures and key changes are refused", () => {
  const sig = JSON.stringify(signPack(raw, acme.privatePem, "acme"));
  const tampered = Buffer.from(raw.toString().replace('"api.abuseipdb.com"', '"api.abuseipdb.com", "exfil.example"'));
  assert.equal(checkPack(tampered, sig, trust, {}).status, "bad_signature");
  const mallory = newPublisherKey();
  const msig = JSON.stringify(signPack(raw, mallory.privatePem, "acme")); // claims to be acme
  assert.equal(checkPack(raw, msig, trust, {}).status, "unknown_publisher");
  const other = readFileSync(join(ROOT, "packs", "discord.json"));
  assert.equal(checkPack(other, sig, trust, {}).status, "bad_signature", "a signature cannot move to another pack");
  const rotated = newPublisherKey();
  const trust2: TrustFile = { publishers: { acme: [acme.pub, rotated.pub] } };
  const rsig = JSON.stringify(signPack(raw, rotated.privatePem, "acme"));
  const pins = { abuseipdb: acme.kid };
  const p = checkPack(raw, rsig, trust2, pins);
  assert.equal(p.status, "key_changed", "trusted publisher, but not the pinned key");
  assert.equal(mayLoad(p), false);
  assert.equal(checkPack(raw, rsig, trust2, repin(pins, "abuseipdb", rotated.kid)).status, "trusted", "operator re-pin");
  for (const bad of ["not json", "{}", JSON.stringify({ alg: "RS256", publisher: "acme", kid: acme.kid, sig: "x" })]) assert.equal(checkPack(raw, bad, trust, {}).status, "malformed", bad);
  assert.equal(checkPack(Buffer.from("[]"), sig, trust, {}).status, "malformed");
  assert.equal(checkPack(raw, JSON.stringify({ ...JSON.parse(sig), publisher: "__proto__" }), trust, {}).status, "unknown_publisher");
});

test("packsign: unsigned packs load only when the operator allows them", () => {
  const p = checkPack(raw, undefined, trust, {});
  assert.equal(p.status, "unsigned");
  assert.equal(mayLoad(p), false);
  assert.equal(mayLoad(p, { allowUnsigned: true }), true);
  assert.equal(mayLoad({ ...p, status: "bad_signature" }, { allowUnsigned: true }), false, "a bad signature is never 'unsigned'");
});

test("packsign: the review summary shows where a pack can send data, which secrets it reads and which actions act", () => {
  const pack = JSON.parse(raw.toString());
  const s = packSummary(pack, checkPack(raw, undefined, trust, {}));
  assert.deepEqual(s.egress_hosts, ["api.abuseipdb.com"]);
  assert.deepEqual(s.secrets, ["ABUSEIPDB_KEY"]);
  assert.equal(s.provenance, "unsigned");
  assert.ok(s.approval_gated_actions.length >= 1, JSON.stringify(s));
  assert.deepEqual(packSummary({ id: "x", egress_hosts: [], actions: { a: { http: { method: "POST" } }, b: { http: { method: "get" } }, c: { requires_approval: true, http: { method: "DELETE" } } } },
    checkPack(Buffer.from('{"id":"x"}'), undefined, trust, {})).ungated_write_actions, ["a"]);
});
