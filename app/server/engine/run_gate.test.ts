// PAR-10: each tenant is its own app with its own cap, so their sum is what the host carries. A shared gate holds the sum
// down, makes runs wait without refusing any, and hands a freed slot to whoever has waited longest.
import test from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { RunGate, runGateFrom } from "./run_gate.ts";
import { makeApp, listen } from "../../tests/helpers.ts";

const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok()); };

test("two apps behind one gate of 1: one run at a time between them, they take turns while both wait, and every run finishes", async () => {
  const held: { who: string; res: http.ServerResponse }[] = [], order: string[] = [];
  const mock = await listen((req, res) => { const who = req.url!.slice(1); order.push(who); held.push({ who, res }); });
  const runGate = new RunGate(1);
  const mk = (name: string) => {
    const app = makeApp({ runGate, maxConcurrent: 2 });
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "call", type: "http", url: `${mock.url}/${name}`, method: "GET" }] }).errors, []);
    const send = () => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    const done = () => (app.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE status='succeeded'").get() as { n: number }).n;
    return { app, send, done };
  };
  try {
    const noisy = mk("noisy"), quiet = mk("quiet");
    noisy.send(); noisy.send(); noisy.send(); noisy.send(); quiet.send();
    for (let i = 1; i <= 5; i++) {
      await until(() => order.length === i);
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(held.length, 1, `one at a time (${order.join()})`);
      held.shift()!.res.end("{}");
    }
    await until(() => noisy.done() === 4 && quiet.done() === 1);
    // noisy began waiting first (its second run), so it has one more turn; quiet is next, ahead of the two noisy runs queued before it.
    assert.deepEqual(order, ["noisy", "noisy", "quiet", "noisy", "noisy"]);
  } finally { await mock.close(); }
});

test("a freed slot wakes the longest waiter, and a waiter with nothing left to run does not hold up the next", () => {
  const gate = new RunGate(1), woke: string[] = [];
  const idle = () => { woke.push("idle"); };
  const busy = () => { woke.push("busy"); assert.equal(gate.take(busy), true); };
  assert.equal(gate.take(() => {}), true);
  assert.equal(gate.take(idle), false);
  assert.equal(gate.take(busy), false);
  assert.equal(gate.take(idle), false, "asking twice does not queue twice");
  gate.release();
  assert.deepEqual(woke, ["idle", "busy"]);
});

test("the setting: unset or blank means no gate; anything but a whole number from 1 stops the start", () => {
  for (const off of [undefined, "", "  "]) assert.equal(runGateFrom(off), undefined);
  assert.equal(runGateFrom("12")!.max, 12);
  for (const bad of ["0", "-1", "2.5", "ten", "1e999"]) assert.throws(() => runGateFrom(bad), /SANTO_MAX_CONCURRENT_TOTAL/, bad);
});
