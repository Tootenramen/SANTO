// The learned shape is capped, and the cap must also bound the WORK: it once took 898 ms on a 90k-key body.
import test from "node:test";
import assert from "node:assert/strict";
import { inferShape, SHAPE_MAX_PATHS, SHAPE_MAX_PATH_CHARS } from "./ingress.ts";

test("inferShape: shape is capped, a 90k-key body is cheap, and types merge across events", () => {
  const wide = Object.fromEntries(Array.from({ length: 90_000 }, (_, i) => ["k" + i, 1]));
  const t0 = performance.now();
  const shape = inferShape(wide);
  const ms = performance.now() - t0;
  assert.equal(Object.keys(shape).length, SHAPE_MAX_PATHS);
  assert.ok(ms < 300, `took ${ms} ms`);
  const small = inferShape({ a: 1, list: [{ b: null }] });
  inferShape({ a: "x" }, small);
  assert.deepEqual(small["$.a"], ["number", "string"]);
  assert.deepEqual(small["$.list[].b"], ["null"]);
});

test("inferShape: a long key cannot be multiplied across its children", () => {
  const children = Object.fromEntries(Array.from({ length: 298 }, (_, i) => ["c" + i, 1]));
  const shape = inferShape({ ["K".repeat(200_000)]: children, ok: { fine: true } });
  assert.ok(JSON.stringify(shape).length < 200, `${JSON.stringify(shape).length} chars`);
  assert.deepEqual(Object.keys(shape), ["$", "$.ok", "$.ok.fine"]);
  const edge = "k".repeat(SHAPE_MAX_PATH_CHARS - 2);
  assert.deepEqual(Object.keys(inferShape({ [edge]: 1, [edge + "x"]: 1 })), ["$", "$." + edge]);
});

test("inferShape: a shape stored with over-long paths is repaired by the next event", () => {
  const stored = { $: ["object"], ["$." + "K".repeat(200_000)]: ["object"], ["$." + "K".repeat(200_000) + ".c1"]: ["number"], "$.kept": ["string"] };
  const shape = inferShape({ n: 2 }, stored);
  assert.deepEqual(Object.keys(shape).sort(), ["$", "$.kept", "$.n"]);
});
