// IDEAS-security #2: hostile-STRUCTURE fixtures for the sender-data body parser (parseBody + inferShape). The fuzz target checks
// "never throws / never slow"; these pin the structural attacks: prototype keys, absurd nesting, key floods, huge numbers.
import test from "node:test";
import assert from "node:assert/strict";
import { parseBody, inferShape } from "../hooks/ingress.ts";

const polluted = () => ({} as Record<string, unknown>).polluted !== undefined || ({} as Record<string, unknown>).admin !== undefined;

test("hostile body: __proto__/constructor keys in JSON and form bodies stay plain own data", () => {
  const j = parseBody("application/json", Buffer.from('{"__proto__":{"polluted":1},"constructor":{"prototype":{"admin":true}}}')) as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(j), Object.prototype);
  assert.ok(Object.hasOwn(j, "__proto__"));
  const f = parseBody("application/x-www-form-urlencoded", Buffer.from("__proto__[polluted]=1&__proto__=x&constructor=y")) as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(f), Object.prototype);
  inferShape(j); inferShape(f);
  assert.equal(polluted(), false);
});

test("hostile body: 200k-deep nesting never throws out of parseBody and inferShape stays bounded", () => {
  const deep = "[".repeat(200_000) + "]".repeat(200_000);
  const t = Date.now();
  const v = parseBody("application/json", Buffer.from(deep));
  assert.ok(v !== undefined);
  assert.ok(Object.keys(inferShape(v)).length <= 301);
  assert.ok(Date.now() - t < 2000, "deep nesting must not cost seconds");
});

test("hostile body: a 50k-key object and 50k-key form leave a bounded shape", () => {
  const keys = Array.from({ length: 50_000 }, (_, i) => `k${i}`);
  const obj = parseBody("application/json", Buffer.from(JSON.stringify(Object.fromEntries(keys.map((k) => [k, 1])))));
  const form = parseBody("application/x-www-form-urlencoded", Buffer.from(keys.map((k) => `${k}=1`).join("&")));
  assert.ok(Object.keys(inferShape(obj)).length <= 301);
  assert.ok(Object.keys(inferShape(form)).length <= 301);
});

test("hostile body: invalid, NUL and lone-surrogate bytes become text or {binary}, never an exception", () => {
  for (const b of [Buffer.from([0xff, 0xfe, 0x00, 0xd8]), Buffer.from("\0\0\0"), Buffer.from("{\"a\":\"\ud800\"}"), Buffer.from("{")]) {
    assert.doesNotThrow(() => parseBody("application/json", b));
    assert.doesNotThrow(() => parseBody("text/plain", b));
  }
});
