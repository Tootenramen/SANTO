// A draft promises an approval between any ai/agent step and anything that acts. An approval with a `when` is skipped when
// that is false, so it keeps the promise only for a later step that is skipped with it: the very same `when`, reading only
// what cannot change in between. Real engine, fake model, local stand-in for the destination.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";
import { draftWorkflow, approvalGaps, type DraftStep } from "./author.ts";
import { validateWorkflow } from "../engine/engine.ts";
import type { AIProvider } from "./provider.ts";

const says = (...replies: unknown[]): AIProvider => {
  let i = 0;
  return { name: "m", async complete() { return { text: JSON.stringify(replies[Math.min(i++, replies.length - 1)]), model: "m", provider: "m" }; } };
};
const draft = (text: string, ...replies: unknown[]) => draftWorkflow({ text, hookId: "hk_1", shape: {}, provider: says(...replies), validate: (w) => validateWorkflow(w) });

const AI = { id: "t", type: "ai", instruction: "Triage. Reply as JSON with severity.", expect_keys: ["severity"] };
const HIGH = "steps.t.output.json.severity == 'high'";
const send = (url: string, when?: string) => ({ id: "send", type: "http", method: "POST", url, ...(when === undefined ? {} : { when }), body: { text: "an event arrived" } });

test("a draft whose only approval the model's own answer can skip never sends unasked", async () => {
  let received = 0;
  const target = await listen((_q, res) => { received++; res.end("ok"); });
  const app = makeApp({ dbPath: ":memory:", ai: { name: "fake", complete: async () => ({ text: '{"severity":"low"}', model: "fake", input_tokens: 1, output_tokens: 1 }) } } as never);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const text = `triage it, ask me when it is high, then post to ${target.url}/in`;
    const d = await draft(text, { trigger: {}, steps: [AI, { id: "ok", type: "approval", when: HIGH, message: "Send?" }, send(`${target.url}/in`)] });
    assert.deepEqual(app.saveWorkflow({ ...d.workflow, trigger: { hook: hook.id } }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"alert":"x"}'), authReason: "t", source: "t" });
    await app.engine.idle();
    const waiting = app.db.prepare("SELECT COUNT(*) n FROM approvals WHERE status='pending'").get() as { n: number };
    assert.deepEqual([received, d.source], [0, "offline"], `sent ${received} time(s) with ${waiting.n} approval(s) waiting`);
  } finally { await target.close(); app.db.close(); }
});

test("the model is told the approval can be skipped, and one repair is taken", async () => {
  const prompts: string[] = [];
  const replies = [
    { trigger: {}, steps: [AI, { id: "ok", type: "approval", when: HIGH, message: "Send?" }, send("https://x.example")] },
    { trigger: {}, steps: [AI, { id: "ok", type: "approval", message: "Send?" }, send("https://x.example")] },
  ];
  let i = 0;
  const p: AIProvider = { name: "m", async complete(r) { prompts.push(r.prompt); return { text: JSON.stringify(replies[i++]), model: "m", provider: "m" }; } };
  const d = await draftWorkflow({ text: "triage it and post it after I approve", hookId: "hk_1", shape: {}, provider: p, validate: (w) => validateWorkflow(w) });
  assert.deepEqual([d.source, d.attempts], ["model", 2]);
  assert.match(prompts[1]!, /^Your previous draft was invalid: step "send" acts after AI step "t" with no approval between \(approval "ok" has a "when", so it can be skipped/);
});

test("with no AI step the draft stands, and says what goes out with nobody asked", async () => {
  const ADMIN = "lower(event.body.role) == 'admin'";
  const grant = (id: string, when?: string) => ({ ...send("https://x.example", when), id });
  const asked = async (...steps: object[]) => {
    const d = await draft("ask me when the role is admin, then post it", { trigger: {}, steps });
    assert.equal(d.source, "model", d.notes.join(" | "));
    return d.notes.filter((n) => n.includes("nobody asked"));
  };
  const ok = { id: "ok", type: "approval", when: ADMIN, message: "Grant?" };
  assert.deepEqual(await asked(ok, grant("send"), grant("second", ADMIN), grant("third")), [
    `approval "ok" is asked only when ${ADMIN}; otherwise "send", "third" can run with nobody asked. A value written another way (a list, extra spaces, another word) also makes it false: check that is what you meant`,
  ]);
  assert.deepEqual(await asked(ok, grant("send", ADMIN)), []);
  assert.deepEqual(await asked({ id: "ok", type: "approval", message: "Grant?" }, grant("send")), []);
  // A later approval with no condition is asked every time, so nothing after it goes out unasked.
  assert.deepEqual(await asked(ok, { id: "sure", type: "approval", message: "Sure?" }, grant("send")), []);
});

test("which conditional approvals count", () => {
  const gaps = (steps: object[]) => approvalGaps(steps as DraftStep[]).length;
  const ask = (when: string, id = "ok") => ({ id, type: "approval", when, message: "go?" });
  const act = (when?: string, id = "send") => ({ ...send("https://x.example", when), id });
  const KIND = "event.body.kind == 'phish'";
  assert.deepEqual({
    sameWhen: gaps([AI, ask(HIGH), act(HIGH)]),
    sameWhenSpaced: gaps([AI, ask(` ${HIGH} `), act(HIGH)]),
    twoActsSameWhen: gaps([AI, ask(KIND), act(KIND), act(KIND, "second")]),
    otherActUnguarded: gaps([AI, ask(KIND), act(KIND), act(undefined, "second")]),
    otherWhen: gaps([AI, ask(HIGH), act("steps.t.output.json.severity != 'low'")]),
    narrowerWhen: gaps([AI, ask(KIND), act(`${KIND} && ${HIGH}`)]),
    noWhenOnAct: gaps([AI, ask(KIND), act()]),
    laterPlainApproval: gaps([AI, ask(KIND), { id: "sure", type: "approval", message: "go?" }, act()]),
    twoConditional: gaps([AI, ask(KIND), ask(HIGH, "also"), act(KIND), act(HIGH, "second")]),
    // What the condition reads can change before the send, so the two need not agree.
    readsVars: gaps([AI, { id: "v", type: "set", vars: { a: "no" } }, ask("vars.a == 'yes'"), { id: "v2", type: "set", vars: { a: "yes" } }, act("vars.a == 'yes'")]),
    readsOwnAnswer: gaps([AI, ask("!exists(steps.ok.status)"), act("!exists(steps.ok.status)")]),
    readsLaterStep: gaps([AI, ask("!exists(steps.mid.status)"), { id: "mid", type: "log", message: "m" }, act("!exists(steps.mid.status)")]),
    readsAllSteps: gaps([AI, ask("len(steps) == 1"), act("len(steps) == 1")]),
    // A second AI step after the approval needs an approval of its own.
    newAiAfter: gaps([AI, ask(KIND), { ...AI, id: "t2" }, act(KIND)]),
    // A loop that thinks and acts cannot be covered from outside.
    groupThinks: gaps([AI, ask(KIND), { id: "each", type: "foreach", when: KIND, items: "{{ event.body.items }}", do: { type: "ai", instruction: "x" } }, { id: "both", type: "parallel", when: KIND, branches: [{ ...AI, id: "p1" }, act(undefined, "p2")] }]),
  }, {
    sameWhen: 0, sameWhenSpaced: 0, twoActsSameWhen: 0, otherActUnguarded: 1, otherWhen: 1, narrowerWhen: 1, noWhenOnAct: 1, laterPlainApproval: 0, twoConditional: 0,
    readsVars: 1, readsOwnAnswer: 1, readsLaterStep: 1, readsAllSteps: 1, newAiAfter: 1, groupThinks: 1,
  });
});
