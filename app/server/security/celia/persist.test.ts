// A restart must forget nothing: grants, revocations and use counts are rebuilt from the verified audit file.
import test from "node:test";
import assert from "node:assert/strict";
import { FileAudit } from "./audit.ts";
import { Gate } from "./gate.ts";
import { POLICY, NOW, req, grant, mk } from "./fixtures.ts";

test("restore: a used grant stays used, a revoked grant stays revoked, an unused grant still works", () => {
  const { gate, audit } = mk([grant({ id: "used" }), grant({ id: "revoked" }), grant({ id: "fresh" })]);
  assert.equal(gate.decide(req({ grantId: "used" })).decision, "allow");
  gate.revoke("revoked", "maria");

  const again = new Gate(POLICY, new FileAudit(audit.path), () => NOW);
  again.restore(audit.path);
  assert.equal(again.decide(req({ id: "r2", grantId: "used" })).rule, "grant.used");
  assert.equal(again.decide(req({ id: "r3", grantId: "revoked" })).rule, "grant.revoked");
  assert.equal(again.decide(req({ id: "r4", grantId: "fresh" })).decision, "allow");
});

test("restore: a denied attempt does not count as a use", () => {
  const { gate, audit } = mk([grant()]);
  gate.decide(req({ grantId: "g1", resource: "hosts/other" })); // wrong scope: denied
  const again = new Gate(POLICY, new FileAudit(audit.path), () => NOW);
  again.restore(audit.path);
  assert.equal(again.decide(req({ id: "r2", grantId: "g1" })).decision, "allow");
});
