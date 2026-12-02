// A body raised to millions of characters, with one unbroken run in it, made seven of the redaction rules run out of
// stack, so the AI step of that event failed and no case was opened (security's probe, 2026-12-01). The text is now read
// again with such a run hidden whole; text the rules can read is read exactly as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pseudonymize, depseudonymize } from "./redact.ts";

const BIG = 6_000_000, WIDE = String.fromCodePoint(0x4e2d);

test("a run of millions of characters no longer stops the reading, whatever it follows", () => {
  const shapes: [string, string][] = [
    ["letters alone", "a".repeat(BIG)],
    ["a key name", `id=${"A-".repeat(BIG / 2)}`],
    ["a bearer", `Authorization: Bearer ${"a".repeat(BIG)}`],
    ["a password", `password=${"7".repeat(BIG)}`],
    ["a private key block", `-----BEGIN PRIVATE KEY-----\n${"a".repeat(BIG)}`],
    ["a name of a mailbox, then a wide letter", `${"a".repeat(BIG)}${WIDE} x`],
  ];
  for (const [name, run] of shapes) {
    const text = `event: ${run}\nuser ana@example.com opened it`;
    const map = new Map<string, string>();
    const t = performance.now();
    const out = pseudonymize(text, "salt", map);
    assert.ok(out.text.length < 400, `${name}: ${out.text.length} characters left`);
    assert.ok(!/aaaa|7777|A-A-/.test(out.text), name);
    // (A private key block's own rule takes what follows it too, up to the end of the next address: it may hide more.)
    assert.match(out.text, /^event: .*\[(?:TOKEN|SECRET|BEARER|CRED):[0-9a-f]{8}\].* opened it$/s, name);
    if (name !== "a private key block") assert.match(out.text, /\nuser \[EMAIL:[0-9a-f]{8}\] opened it$/, name);
    // What was hidden maps back, for trusted code.
    assert.equal(depseudonymize(out.text, map), text, name);
    assert.ok(performance.now() - t < 20_000, `${name}: ${Math.round(performance.now() - t)} ms`);
  }
});

test("text the rules can read is read as it always was, even with a long run in it", () => {
  // Nothing hides dots, so a run of 150,000 of them stays whole: the second reading is only for text that cannot be read.
  const dots = ".".repeat(150_000);
  assert.equal(pseudonymize(`x ${dots} y`, "salt").text, `x ${dots} y`);
  const out = pseudonymize("password=hunter22 and ana@example.com", "salt");
  assert.match(out.text, /^password=\[CRED:[0-9a-f]{8}\] and \[EMAIL:[0-9a-f]{8}\]$/);
  assert.equal(out.count, 2);
});

test("hiding the runs keeps what else the event says, and a second long run is its own token", () => {
  const text = `{"a":"${"x".repeat(BIG)}","who":"ana@example.com","b":"${"y".repeat(BIG / 2)}z"}`;
  const out = pseudonymize(text, "salt").text;
  assert.match(out, /^\{"a":"\[TOKEN:[0-9a-f]{8}\]","who":"\[EMAIL:[0-9a-f]{8}\]","b":"\[TOKEN:[0-9a-f]{8}\]"\}$/);
  assert.notEqual(out.match(/TOKEN:([0-9a-f]{8})/g)![0], out.match(/TOKEN:([0-9a-f]{8})/g)![1]);
});

test("an event padded to millions of characters still gets its AI step and its case", async () => {
  const { makeApp } = await import("../../tests/helpers.ts");
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const hook = app.createHook({ name: "mail", auth: "none", max_body: 10_485_760 });
    assert.deepEqual(app.saveWorkflow({ id: "triage", name: "triage", trigger: { hook: hook.id }, steps: [
      { id: "read", type: "ai", instruction: "Triage this alert.", input: "{{ event.body }}" },
      { id: "kase", type: "case", title: "Alert to look at", severity: "high" }] }).errors, []);
    for (const pad of ["", "a".repeat(BIG), "deadbeef".repeat(BIG / 8)]) {
      const body = Buffer.from(JSON.stringify({ alert: "Failed sign-ins then success for admin", attachment: pad }));
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body, authReason: "test", source: "test" }).runs[0]!;
      await app.engine.idle();
      const r = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string | null };
      const cases = (app.db.prepare("SELECT COUNT(*) AS n FROM cases WHERE run_id=?").get(run) as { n: number }).n;
      assert.deepEqual([pad.length, r.status, r.error, cases], [pad.length, "succeeded", null, 1]);
    }
  } finally { app.db.close(); }
});

test("a Basic credential of many colons and a control character at the end costs little", () => {
  const basic = (decoded: string) => pseudonymize(`Authorization: Basic ${Buffer.from(decoded, "latin1").toString("base64")}`, "salt").text;
  const t = performance.now();
  assert.match(basic("a:".repeat(250_000) + "\u0001"), /^Authorization: Basic \S+$/);
  assert.ok(performance.now() - t < 3_000, `${Math.round(performance.now() - t)} ms`);
  // The answer is as it was: user:password is hidden as a credential, text that is not one is left to the token rule.
  assert.match(basic("ana:hunter2"), /^Authorization: \[BEARER:[0-9a-f]{8}\]$/);
  assert.match(basic("no colon here"), /^Authorization: Basic \S+$/);
});
