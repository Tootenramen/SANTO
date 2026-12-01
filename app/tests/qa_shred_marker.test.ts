// A tenant removal that stops while removing the key files must already have removed the marker: otherwise the tenant is
// still listed and served, over whatever is left. (A directory where a key file should be makes that removal fail.)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TenantHost } from "../server/security/tenancy.ts";
import { tmp } from "./helpers.ts";

test("a removal that stops at the first key file leaves a tenant that is not listed or served", () => {
  const host = new TenantHost({ root: tmp(), factory: () => ({}) });
  const dir = host.provision("acme");
  mkdirSync(join(dir, "master.key"));
  writeFileSync(join(dir, "master.key", "in-the-way"), "x");
  assert.throws(() => host.shred("acme"), { code: "incomplete" });
  assert.deepEqual(host.list(), []);
  assert.equal(host.get("acme"), undefined);
  assert.throws(() => host.provision("acme"), { code: "leftover" });
  rmSync(join(dir, "master.key"), { recursive: true });
  host.shred("acme");
  assert.deepEqual(host.list(), []);
});
