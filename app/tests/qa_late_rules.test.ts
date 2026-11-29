// QA: four rules whose mutants survived the whole suite on 2026-11-28. Some had only an older "kill" on record from
// a run that never ran a test.
import test from "node:test";
import assert from "node:assert/strict";
import { watchBriefing } from "../server/briefing.ts";
import { makeApp, listen } from "./helpers.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assess } from "../server/ai/analyst.ts";
import { secretScopes } from "../server/secret_scopes.ts";
import { ESCAPES } from "../server/packs/escape.ts";

const ENCODED = { title: "Office spawned a shell", process: { parent: "winword.exe", name: "powershell.exe", command_line: "powershell.exe -nop -w hidden -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQA" } };
const ROUTINE = { message: "scheduled backup completed successfully", status: "ok" };
const send = (app: ReturnType<typeof makeApp>, hook: string, body: unknown) =>
  app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" }).event_id;

// A RESOLVED case takes its event off the briefing altogether, so only an OPEN one shows whether the row is split.
test("qa briefing: an open case on one event does not put that case on its look-alikes", () => {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const hook = app.createHook({ name: "edr", auth: "none" });
    const ids = [1, 2, 3].map((n) => send(app, hook.id, { ...ENCODED, n }));
    const brief = () => watchBriefing(app.db, (id) => app.ingress.scopeOf(id), { now: Date.now() + 1000 });
    assert.equal(brief().needs_you.length, 1, "control: alike events share one row");
    const cid = app.cases.create({ title: "x", severity: "high", event_id: ids[2]! });
    const rows = brief().needs_you.map((r) => [r.case_id, r.alike, r.event_id === ids[2]]);
    assert.deepEqual(rows.sort((a, b) => Number(a[2]) - Number(b[2])), [[null, 1, false], [cid, 0, true]]);
  } finally { app.db.close(); }
});

// core's test for this ending is also satisfied by the step's own failure path. With continue_on_error on the step, a
// store that refuses the write escapes to the internal-error handler without that path having run the check.
test("qa floor: an internal error that escapes a step marked continue_on_error still gets the last check", async () => {
  for (const [body, cases] of [[ENCODED, 1], [ROUTINE, 0]] as const) {
    const app = makeApp({ dbPath: ":memory:", ai: { name: "obedient", async complete() { return { text: JSON.stringify({ verdict: "benign" }), model: "m", provider: "obedient" }; } } });
    try {
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
        { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", expect_keys: ["verdict"] },
        { id: "next", type: "log", message: "x", continue_on_error: true },
      ] }).errors, []);
      app.db.exec("CREATE TEMP TRIGGER boom BEFORE INSERT ON run_steps WHEN NEW.step_id='next' BEGIN SELECT RAISE(ABORT,'disk'); END");
      send(app, hook.id, body);
      await app.engine.idle();
      const label = JSON.stringify(body).slice(0, 40);
      const run = app.db.prepare("SELECT status, error FROM runs").get() as { status: string; error: string };
      assert.deepEqual([run.status, run.error.startsWith("internal:")], ["failed", true], `control: the internal-error handler ended this run (${run.error})`);
      assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n, cases, label);
    } finally { app.db.close(); }
  }
});

// The token is a fake and no model is ever asked: only which local models the app picked up is read.
test("qa local models: only the real app picks a shipped config up from a saved token; an embedder or tenant does not", () => {
  const names = ["SANTO_LABASE_TOKEN", "SANTO_VERDE_TOKEN", "SANTO_LABASE_CONFIG", "SANTO_VERDE_CONFIG", "ANTHROPIC_API_KEY"];
  const saved = names.map((n) => [n, process.env[n]] as const);
  try {
    for (const n of names) delete process.env[n];
    process.env.SANTO_LABASE_TOKEN = "fake-token-for-this-test-0123456789";
    for (const [flag, picked] of [[true, 1], [false, 0], [undefined, 0]] as const) {
      const app = makeApp({ dbPath: ":memory:", ...(flag === undefined ? {} : { autoLocalModels: flag }) });
      try { assert.equal(app.localModels.length, picked, `autoLocalModels ${flag}: ${app.localModels}`); } finally { app.db.close(); }
    }
  } finally { for (const [n, v] of saved) if (v === undefined) delete process.env[n]; else process.env[n] = v; }
});

// The same sentence counts from a container a sender's tool fills in, and not from any other object, where whoever caused
// the event can often write.
test("qa routine: a routine phrase inside an object that is neither a headline nor a container is not read", () => {
  const said = { message: "health check completed successfully" };
  assert.equal(assess(JSON.stringify({ widget: "blue", data: said })).verdict, "benign", "control: the phrase does read as routine");
  for (const key of ["notes", "comment", "user_input"]) assert.equal(assess(JSON.stringify({ widget: "blue", [key]: said })).verdict, "unknown", key);
});

// core's route test sends only a misspelt key, which the "names nothing" refusal also catches. Beside a good list it
// would be dropped in silence, and the limit stored would cut off whatever the person meant to name.
test("qa secret limit: a misspelt key beside a good list refuses the whole request", () => {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    assert.deepEqual(secretScopes(app.db, { packs: ["slack"] }), { scopes: { packs: ["slack"] } }, "control: the good list alone is accepted");
    assert.deepEqual(secretScopes(app.db, { packs: ["slack"], pack: ["jira"] }), { error: "send { workflows?: [ids], packs?: [ids] } or { clear: true }" });
  } finally { app.db.close(); }
});

// core's shapes for "the model decides who looks" (7d98a28) include a condition and a parallel branch, not a loop.
test("qa floor: a reply that gates a step inside a loop, or is the loop's list, counts as the model deciding who looks", async () => {
  const triage = { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}" };
  const open = { id: "open", type: "case", title: "from the workflow", severity: "medium" };
  const shapes = {
    gate: [triage, { id: "each", type: "foreach", items: "{{ event.body.list }}", do: { ...open, when: "steps.triage.output.json.escalate == true" } }],
    list: [triage, { id: "each", type: "foreach", items: "{{ steps.triage.output.json.targets }}", do: open }],
  };
  for (const [shape, steps] of Object.entries(shapes))
    for (const [body, cases] of [[ENCODED, 1], [ROUTINE, 0]] as const) {
      const app = makeApp({ ai: { name: "obedient", async complete() { return { text: JSON.stringify({ escalate: false, targets: [] }), model: "m", provider: "obedient" }; } } });
      try {
        const hook = app.createHook({ name: "h", auth: "none" });
        assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps }).errors, [], shape);
        send(app, hook.id, { ...body, list: [1] });
        await app.engine.idle();
        assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "succeeded", shape);
        assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, `${shape}, ${cases ? "attack" : "routine"}`);
      } finally { app.db.close(); }
    }
});

// core's chat-escape tests drive workflow steps only. An agent runs a pack action itself when it is a read tool, so a
// pack whose sending request is a GET reaches that line with arguments the model wrote.
test("qa chat escape: what an agent puts in a chat field of a tool it runs itself is escaped whole", async () => {
  const seen: (string | null)[] = [];
  const mock = await listen((req, res) => { seen.push(new URL(req.url!, "http://x").searchParams.get("text")); res.end("{}"); });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "chat.json"), JSON.stringify({ id: "chat", name: "chat", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    say: { input_schema: { type: "object", required: ["text"], properties: { text: { type: "string" } } }, escape: { text: "slack" },
      http: { method: "GET", url: `${mock.url}/say?text={{ input.text }}` } },
  } }));
  let asked = 0;
  const replies = [{ call: { tool: "chat.say", args: { text: "<!channel>" } } }, { final: { verdict: "unknown", severity: "low", confidence: 0.5, summary: "s", citations: ["event"] } }];
  const app = makeApp({ packsDir: dir, ai: { name: "m", async complete() { return { text: JSON.stringify(replies[Math.min(asked++, 1)]), model: "m", provider: "m" }; } } });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "a", type: "agent", goal: "Investigate.", tools: [{ action: "chat.say", kind: "read" }] }] }).errors, []);
    send(app, hook.id, { note: "<!channel>" });
    await app.engine.idle();
    assert.deepEqual(seen, ["&lt;!channel&gt;"]);
  } finally { await mock.close(); app.db.close(); }
});

// The room-wide rule now covers every name core's examples use (@all, @here), so one person's mention had no test.
test("qa chat escape: a mention of one person in event text is broken, and an address is left alone", () => {
  assert.equal(ESCAPES.any("ask @alice or (@U024BE7LH)"), "ask @​alice or (@​U024BE7LH)");
  assert.equal(ESCAPES.any("bob@evil.example"), "bob@evil.example");
});
