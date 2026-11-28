import test from "node:test";
import assert from "node:assert/strict";
import { parseCron, nextCron, backoffDelay, retryPolicy, checkRetry, retryClass, RETRY_LIMITS } from "./control.ts";

const at = (s: string) => Date.parse(s);
const iso = (t: number | undefined) => (t === undefined ? "never" : new Date(t).toISOString());

test("cron-lite: next fire times (UTC), lists, ranges, steps, dom/dow OR rule", () => {
  const n = (expr: string, from: string) => iso(nextCron(parseCron(expr), at(from)));
  assert.equal(n("*/15 * * * *", "2026-10-27T10:07:30Z"), "2026-10-27T10:15:00.000Z");
  assert.equal(n("0 9 * * 1-5", "2026-10-30T09:00:00Z"), "2026-11-02T09:00:00.000Z", "Friday 09:00 -> Monday 09:00 (strictly after)");
  assert.equal(n("30 2 1 * *", "2026-10-27T00:00:00Z"), "2026-11-01T02:30:00.000Z");
  assert.equal(n("0 0 29 2 *", "2026-03-01T00:00:00Z"), "2028-02-29T00:00:00.000Z", "leap day");
  assert.equal(n("0 12 13 * 5", "2026-10-27T00:00:00Z"), "2026-10-30T12:00:00.000Z", "dom OR dow: the Friday comes before the 13th");
  assert.equal(n("5,10 3 * * 7", "2026-10-27T00:00:00Z"), "2026-11-01T03:05:00.000Z", "7 means Sunday");
  assert.equal(n("0 0 31 2 *", "2026-01-01T00:00:00Z"), "never", "Feb 31 never fires and the search is bounded");
  for (const bad of ["* * * *", "60 * * * *", "* 24 * * *", "*/0 * * * *", "5-1 * * * *", "a * * * *", "* * * 13 *"]) assert.throws(() => parseCron(bad), Error, bad);
});

test("retry: policy caps, exponential ceiling with full jitter, and what is never retried", () => {
  assert.deepEqual(checkRetry({ max_attempts: 3, backoff_ms: 100 }), []);
  assert.deepEqual(checkRetry({ max_attempts: 50 }), [`retry.max_attempts must be 1..${RETRY_LIMITS.maxAttempts}`]);
  assert.deepEqual(checkRetry({ backoff_ms: 10 ** 9, forever: true }), ["retry.forever: unknown", `retry.backoff_ms must be 0..${RETRY_LIMITS.maxBackoffMs}`]);
  const p = retryPolicy({ max_attempts: 4, backoff_ms: 100, max_backoff_ms: 300 });
  assert.deepEqual([1, 2, 3, 4].map((n) => backoffDelay(p, n, () => 0.999999)), [99, 199, 299, 299], "ceiling doubles, capped at max_backoff_ms");
  assert.deepEqual([1, 2, 3].map((n) => backoffDelay(p, n, () => 0)), [0, 0, 0]);
  assert.equal(retryClass({ status: 503 }), "5xx");
  assert.equal(retryClass({ status: 429 }), "429");
  assert.equal(retryClass({ status: 404 }), undefined);
  assert.equal(retryClass(new Error("timeout")), "network");
  assert.equal(retryClass(new Error("connect ECONNREFUSED 127.0.0.1:1")), "network");
  assert.equal(retryClass(new Error("egress_blocked (not_allowlisted): timeout")), undefined, "policy refusals are final even if the text mentions a timeout");
  assert.equal(retryClass(new Error("tainted_input_requires_approval")), undefined);
});
