// A whole number above 2^53 is rounded by JSON.parse: an action would then name another device than the one in the event.
import test from "node:test";
import assert from "node:assert/strict";
import { parseJsonExact } from "./exact_json.ts";
import { redactBody } from "./fieldredact.ts";
import { makeApp, listen } from "../../tests/helpers.ts";

const BIG = "1234567890123456789", NEXT = "1234567890123456788";

test("a whole number that cannot be held exactly stays as its digits; every other value is what JSON.parse gives", () => {
  assert.deepEqual(parseJsonExact(`{"a":${BIG},"b":[-${BIG},9007199254740992,9007199254740991,-9007199254740991,0,-0,1.5]}`),
    { a: BIG, b: [`-${BIG}`, "9007199254740992", 9007199254740991, -9007199254740991, 0, -0, 1.5] });
  assert.equal(parseJsonExact(BIG), BIG);
  // Fractions and exponents are not ids: left as they were.
  assert.deepEqual(parseJsonExact(`[12345678901234567.5,1e300,123456789012345678e2]`), JSON.parse(`[12345678901234567.5,1e300,123456789012345678e2]`));
  // Digits inside text, whatever surrounds them, are untouched.
  for (const s of [BIG, `"${BIG}`, `x\\":${BIG},"`, "\\", `\\\\"${BIG}`, `{"k":${BIG}}`]) {
    const text = JSON.stringify({ [s]: s, n: 1, t: [true, null, s] });
    assert.deepEqual(parseJsonExact(text), JSON.parse(text), text);
    assert.deepEqual(parseJsonExact(`[${text},${BIG}]`), [JSON.parse(text), BIG], text);
  }
});

test("what JSON.parse refuses is still refused, also where quoting a number would have made it readable", () => {
  for (const bad of [`{${BIG}:1}`, `[${BIG},]`, `{"a":0${BIG}}`, `{"a":${BIG}`, `"${BIG}`, ""]) assert.throws(() => parseJsonExact(bad), SyntaxError, bad);
});

test("random documents come back as JSON.parse reads them, except for the big whole numbers, which keep every digit", () => {
  let seed = 42;
  const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const piece = () => ['"', "\\", "1", BIG, ":", ",", "{", "}", "-", " ", "e", ".", "\n", "é"][rand(14)]!;
  const word = () => Array.from({ length: rand(8) }, piece).join("");
  const make = (depth: number): [string, unknown] => {
    const k = rand(depth > 3 ? 4 : 6);
    if (k === 0) { const w = word(); return [JSON.stringify(w), w]; }
    if (k === 1) { const d = `${rand(2) ? "-" : ""}${1 + rand(9)}${String(1e17 + rand(1e9)).slice(0, 17)}`; return [d, d]; }
    if (k === 2) { const n = rand(1000) - 500; return [String(n), n]; }
    if (k === 3) return ["true", true];
    const items = Array.from({ length: rand(4) }, () => make(depth + 1));
    if (k === 4) return [`[${items.map((i) => i[0]).join(" ,\n")}]`, items.map((i) => i[1])];
    const keys = items.map((_, i) => `${i}${word()}`);
    return [`{${items.map((it, i) => `${JSON.stringify(keys[i])} : ${it[0]}`).join(",")}}`, Object.fromEntries(items.map((it, i) => [keys[i]!, it[1]]))];
  };
  for (let i = 0; i < 3000; i++) { const [text, want] = make(0); assert.deepEqual(parseJsonExact(text), want, text); }
});

test("deep nesting with a big number in it reads as JSON, as it does without one", () => {
  let v = parseJsonExact("[".repeat(50_000) + BIG + "]".repeat(50_000)) as unknown;
  while (Array.isArray(v)) v = v[0];
  assert.equal(v, BIG);
});

test("redaction hands the pipeline the same exact number it stores", () => {
  const r = redactBody("application/json", Buffer.from(`{"id":${BIG},"password":"x"}`), ["password"]);
  assert.ok(r.body.toString().includes(`"id":${BIG}`));
  assert.equal((r.parsed as { id: unknown }).id, BIG);
});

test("from the event to the approval card, the action, the lookup reply and the idempotency key, every digit is kept", async () => {
  const sent: string[] = [];
  const mock = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { sent.push(`${req.url} ${body}`); res.setHeader("content-type", "application/json"); res.end(`{"owner_id":${NEXT}}`); });
  });
  const app = makeApp();
  try {
    const hook = app.createHook({ name: "h", auth: "none", idempotency_path: "id" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "contain {{ event.body.device_id }}?" },
      { id: "find", type: "http", method: "GET", url: `${mock.url}/devices/{{ event.body.device_id }}` },
      { id: "act", type: "http", method: "POST", url: `${mock.url}/contain`, body: { id: "{{ steps.find.output.body.owner_id }}" } },
    ] }).errors, []);
    const send = (id: string) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(`{"id":${id},"device_id":${id}}`), authReason: "t", source: "t" });
    assert.equal(send(BIG).duplicate, false);
    await app.engine.idle();
    const apr = app.db.prepare("SELECT id, message FROM approvals").get() as { id: string; message: string };
    assert.equal(apr.message, `contain ${BIG}?`);
    app.engine.decide(apr.id, "approved", "alice");
    await app.engine.idle();
    assert.deepEqual(sent, [`/devices/${BIG} `, `/contain {"id":"${NEXT}"}`]);
    assert.equal(send(NEXT).duplicate, false, "two ids that round to one number are two events");
    assert.equal(send(BIG).duplicate, true);
  } finally { await mock.close(); }
});
