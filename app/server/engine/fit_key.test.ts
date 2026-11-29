// A dedup key or alias has a length limit, and whoever names a resource chooses how long it is. Cutting a key would merge
// two alerts that differ only at the end, so fit_key() keeps them apart.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evalExpr, resolve, checkExpr, ExprError } from "./expr.ts";

const ev = (src: string, body: unknown, more: object = {}) => evalExpr(src, { scope: { event: { body } }, refs: new Set<string>(), secretsOk: false, ...more });
const fit = (v: unknown, n = 48) => ev(`fit_key(event.body.v, ${n})`, { v }) as string;
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 32);

test("a value within the limit is itself; a longer one is exactly the limit: its start and a hash of all of it", () => {
  for (const same of ["", "web-01", "x".repeat(48)]) assert.equal(fit(same), same);
  assert.equal(fit(7), "7");
  assert.equal(fit(undefined), "");
  const long = "a".repeat(49);
  assert.equal(fit(long), `${"a".repeat(15)}~${sha(long)}`);
  assert.equal(fit(long).length, 48);
  assert.equal(fit("b".repeat(5000), 255).length, 255);
});

test("two long values that differ only at the end stay two keys, and the same value is the same key", () => {
  const base = "deletion-" + "r".repeat(5000);
  assert.notEqual(fit(base + "1", 255), fit(base + "2", 255));
  assert.equal(fit(base + "1", 255), fit(base + "1", 255));
  assert.equal(fit({ id: "z".repeat(100) }), `{"id":"${"z".repeat(8)}~${sha(JSON.stringify({ id: "z".repeat(100) }))}`);
});

test("the cut never leaves half a character", () => {
  const v = "a".repeat(14) + "\u{1F600}".repeat(40);
  assert.equal(fit(v), `${"a".repeat(14)}~${sha(v)}`);
});

test("a length that is not a whole number from 48 to 4096 is refused, in a template and on its own", () => {
  for (const n of ["47", "4097", "48.5", "'long'", "true", "null"]) assert.throws(() => ev(`fit_key('x', ${n})`, {}), ExprError, n);
  assert.throws(() => ev("fit_key('x')", {}), ExprError);
  assert.throws(() => resolve("k-{{ fit_key('x', 5) }}", { scope: {}, refs: new Set(), secretsOk: false }), /fit_key: /);
  checkExpr("fit_key(event.body.id, 255)");
});

test("it will not shorten a secret, since part of one would not be masked in records", () => {
  const secrets = { secretsOk: true, onSecret: () => "s".repeat(80) };
  assert.throws(() => ev("fit_key(secrets.T, 48)", {}, secrets), /not for secrets/);
  assert.throws(() => ev("fit_key(lower(secrets.T), 48)", {}, secrets), /not for secrets/);
  assert.equal(ev("len(secrets.T) == len(fit_key('ok', 48))", {}, secrets), false);
  checkExpr("fit_key(event.body.id, 255) == secrets.T");
});
