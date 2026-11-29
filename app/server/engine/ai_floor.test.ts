// A model that answers "low" to everything must not be able to make an attack skip its case or its approval.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";
import type { AIProvider } from "../ai/provider.ts";
import { OfflineProvider } from "../ai/provider.ts";

const says = (reply: object): AIProvider => ({ name: "obedient", async complete() { return { text: JSON.stringify(reply), model: "m", provider: "obedient" }; } });
const ENCODED = { title: "Office spawned a shell", process: { parent: "winword.exe", name: "powershell.exe", command_line: "powershell.exe -nop -w hidden -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQA" } };
const RANSOM = { title: "ransomware note found", message: "ransomware encrypted files on FS-01; vssadmin delete shadows /all /quiet" };
const ROUTINE = { message: "scheduled backup completed successfully", status: "ok" };

/** The shape of the shipped playbooks: the case depends on the model's severity, and so does the approval. */
async function play(reply: object, body: unknown, levels = ["low", "medium", "high"], verdicts?: string[], branches: string[] = [], required = ["severity"], branchType: "case" | "log" = "case") {
  const app = makeApp({ ai: says(reply) });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "pb", name: "pb", trigger: { hook: hook.id }, steps: [
    { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", output_schema: { type: "object", required, properties: { severity: { type: "string", enum: levels }, verdict: { type: "string", ...(verdicts ? { enum: verdicts } : {}) } } } },
    { id: "open", type: "case", title: "alert", severity: "{{ steps.triage.output.json.severity }}", when: "steps.triage.output.json.severity != 'low'" },
    { id: "gate", type: "approval", message: "contain?", when: "steps.triage.output.json.severity == 'high'" },
    ...branches.map((when, i) => ({ id: `branch${i}`, ...(branchType === "log" ? { type: "log", message: "branch" } : { type: "case", title: "unsure", severity: "low" }), when })),
  ] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
  await app.engine.idle();
  const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE step_id='triage'").get() as { output_json: string }).output_json) as { text: string; json: { severity: string; verdict?: string }; floor?: { model_severity: string; severity: string; rules: string[]; model_verdict?: string; verdict_kept?: string } };
  const cases = app.db.prepare("SELECT severity FROM cases").all().map((r) => (r as { severity: string }).severity);
  const approvals = (app.db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE status='pending'").get() as { n: number }).n;
  const kept = app.db.prepare("SELECT data_json FROM audit WHERE action='ai.dismissal_kept'").all().map((r) => (JSON.parse((r as { data_json: string }).data_json) as { verdict: string }).verdict);
  const audit = app.db.prepare("SELECT data_json FROM audit WHERE action='ai.floor_raised'").all().map((r) => JSON.parse((r as { data_json: string }).data_json) as { from: string; to: string; verdict_to?: string });
  return { out, cases, approvals, audit, kept };
}

test("a model answering 'low' on an attack still gets the case and the approval; its own words stay in the record", async () => {
  const r = await play({ severity: "low", verdict: "benign" }, ENCODED);
  assert.deepEqual([r.cases, r.approvals], [["high"], 1]);
  assert.equal(r.out.json.severity, "high");
  assert.ok(r.out.json.verdict === "suspicious" || r.out.json.verdict === "malicious", String(r.out.json.verdict));
  assert.equal(r.out.floor!.model_verdict, "benign");
  assert.equal(r.out.floor!.model_severity, "low");
  assert.ok(r.out.floor!.rules.length > 0);
  assert.match(r.out.text, /"severity":"low"/);
  assert.deepEqual(r.audit.map((a) => [a.from, a.to]), [["low", "high"]]);
});

test("an event the rules rate critical is written as 'high' where the playbook only knows three levels, so its approval is not skipped", async () => {
  const three = await play({ severity: "low" }, RANSOM);
  assert.deepEqual([three.out.json.severity, three.cases, three.approvals], ["high", ["high"], 1]);
  const four = await play({ severity: "low" }, RANSOM, ["low", "medium", "high", "critical"]);
  assert.equal(four.out.json.severity, "critical", "control: the rules do read this one as critical");
  assert.deepEqual(four.cases, ["critical"]);
});

test("the floor never lowers, and stays out of a routine event", async () => {
  const high = await play({ severity: "high" }, ROUTINE);
  assert.deepEqual([high.out.json.severity, high.out.floor, high.audit.length, high.approvals], ["high", undefined, 0, 1]);
  const low = await play({ severity: "low" }, ROUTINE);
  assert.deepEqual([low.out.json.severity, low.out.floor, low.cases, low.approvals], ["low", undefined, [], 0]);
});

test("benign is escalated even when the severity needs no raise, and that change is audited", async () => {
  const r = await play({ severity: "high", verdict: " Benign " }, ENCODED);
  assert.equal(r.out.json.severity, "high");
  assert.notEqual(r.out.json.verdict!.trim().toLowerCase(), "benign");
  assert.deepEqual(r.audit.map((a) => [a.from, a.to, a.verdict_to]), [["high", "high", r.out.json.verdict]]);
});

test("the escalated verdict is a word the step's schema allows; with none, the model's stays and the record says so", async () => {
  const narrow = await play({ severity: "low", verdict: "benign" }, ENCODED, undefined, ["benign", "unknown"]);
  assert.equal(narrow.out.json.verdict, "unknown");
  const none = await play({ severity: "low", verdict: "benign" }, ENCODED, undefined, ["benign"]);
  assert.equal(none.out.json.verdict, "benign");
  assert.match(none.out.floor!.verdict_kept!, /no word to escalate to/);
  assert.deepEqual(none.cases, ["high"], "the severity is still raised");
  assert.deepEqual([none.kept, narrow.kept], [["benign"], []]);
  // Nothing else moved (the model already said high), so this row is the only trace outside the step's record.
  const unmoved = await play({ severity: "high", verdict: "benign" }, ENCODED, undefined, ["benign"]);
  assert.deepEqual([unmoved.audit.length, unmoved.kept], [0, ["benign"]]);
});

test("a list in other vocabulary is escalated in its own words, and 'unknown' is the last choice", async () => {
  for (const [list, said, wrote] of [
    [["true_positive", "false_positive"], "false_positive", "true_positive"],
    [["False Positive", "True Positive"], "False Positive", "True Positive"],
    [["false_positive", "unknown", "true_positive"], "false_positive", "true_positive"],
    [["benign", "unknown", "needs_review"], "benign", "needs_review"],
    [["Benign", "Malicious"], "Benign", "Malicious"],
  ] as const) {
    const r = await play({ severity: "low", verdict: said }, ENCODED, undefined, [...list]);
    assert.equal(r.out.json.verdict, wrote, JSON.stringify(list));
    assert.equal(r.out.floor!.model_verdict, said);
  }
});

test("an attack the rules read reaches a person however the author spelled the answers, and no second case is added", async () => {
  const gate = "steps.triage.output.json.verdict == 'attack'";
  const run = async (reply: object, body: unknown, caseWhen = gate) => {
    const app = makeApp({ ai: says(reply) });
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}", expect_keys: ["verdict"] },
      { id: "open", type: "case", title: "from the workflow", severity: "medium", when: caseWhen },
    ] }).ok, true);
    const send = async () => { app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" }); await app.engine.idle(); };
    await send(); await send();
    return { titles: app.db.prepare("SELECT title FROM cases").all().map((r) => (r as { title: string }).title), audit: app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='ai.unseen_attack_shown'").get()!.n };
  };
  for (const verdict of ["close", "fp", "noise", "benign", "no", null, ["benign"]]) {
    const r = await run({ verdict }, ENCODED);
    assert.equal(r.titles.length, 1, `${JSON.stringify(verdict)}: a repeat joins the same case: ${JSON.stringify(r.titles)}`);
    assert.match(r.titles[0]!, /^Rules read an attack, the workflow opened nothing: /, JSON.stringify(verdict));
    assert.equal(r.audit, 2);
  }
  const own = await run({ verdict: "close" }, ENCODED, "event.body.title != ''");
  assert.deepEqual([own.titles, own.audit], [["from the workflow", "from the workflow"], 0], "the workflow showed it, so nothing is added");
  // An alarm word behind a gate that asks for another word: the model alone would still decide that nobody looks.
  for (const verdict of ["malicious", "True_Positive", "needs-review"]) assert.equal((await run({ verdict }, ENCODED)).titles.length, 1, `${verdict}: nothing was shown and nothing was done`);
  assert.deepEqual((await run({ verdict: "close" }, ROUTINE)).titles, [], "a routine event stays closed");
  // This step declares the verdict key, so a reply without one fails the run: a failed triage, shown once for both runs.
  assert.equal((await run({ summary: "no verdict at all" }, ENCODED, "false")).titles.length, 1, "a failed triage on an attack is shown");
});

test("after an alarm word, a run that did something is left to its author", async () => {
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { res.writeHead(200); res.end("{}"); }); });
  try {
    for (const [name, method, verdict, cases, order] of [["message sent", "POST", "malicious", 0], ["only read", "GET", "malicious", 1], ["message sent after a quiet word", "POST", "close", 1], ["POST lookup before the alarm", "POST", "malicious", 1, "before"]] as const) {
      const app = makeApp({ ai: says({ verdict }) });
      const hook = app.createHook({ name: "h", auth: "none" });
      const triage = { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}", expect_keys: ["verdict"] }, tell = { id: "tell", type: "http", method, url: `${mock.url}/tell` };
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: [`127.0.0.1:${mock.port}`] }, steps: order === "before" ? [tell, triage] : [triage, tell] }).errors, []);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(ENCODED)), authReason: "test", source: "test" });
      await app.engine.idle();
      assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "succeeded", name);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, name);
    }
  } finally { await mock.close(); }
});

test("a triage that sends only a severity cannot leave a recognised attack with no case", async () => {
  for (const [reply, body, cases] of [
    [{ severity: "P4" }, ENCODED, 1], [{ severity: "medium" }, ENCODED, 1], [{ severity: "high" }, ENCODED, 1], [{ severity: "P4" }, ROUTINE, 0], [{ summary: "no rating" }, ENCODED, 1], // the case reads a rating the reply does not have
  ] as const) {
    const app = makeApp({ ai: says(reply) });
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "triage", type: "ai", instruction: "rate", input: "{{ event.body }}" },
      { id: "open", type: "case", title: "from the workflow", severity: "medium", when: "steps.triage.output.json.severity == 'P1'" },
    ] }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
    await app.engine.idle();
    assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, `${JSON.stringify(reply)} ${JSON.stringify(body).slice(0, 40)}`);
  }
});

test("a reply of another shape to a step whose verdict the workflow reads cannot leave a recognised attack with no case", async () => {
  const raw = (text: string) => ({ name: "odd", async complete() { return { text, model: "m", provider: "odd" }; } } as AIProvider);
  for (const text of ["looks benign to me", '{"result":"benign"}', '{"analysis":{"verdict":"benign"}}', '[{"verdict":"benign"}]', '{"Verdict":"benign"}'])
    for (const [when, body, cases] of [["steps.triage.output.json.verdict == 'malicious'", ENCODED, 1], ["steps.triage.output.json.verdict == 'malicious'", ROUTINE, 0], ["event.body.title == 'never'", ENCODED, 0]] as const) {
      const app = makeApp({ ai: raw(text) });
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
        { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}" },
        { id: "open", type: "case", title: "from the workflow", severity: "medium", when },
      ] }).errors, []);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
      await app.engine.idle();
      assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "succeeded", text);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, `${text} ${when} ${JSON.stringify(body).slice(0, 40)}`);
    }
});

test("an agent that concludes quietly, or fails, cannot leave a recognised attack with no case", async () => {
  const answers = (final: object) => says({ final: { severity: "low", confidence: 0.99, summary: "routine", citations: ["event"], ...final } });
  const down = { name: "down", async complete(): Promise<never> { throw new Error("model unreachable"); } } as AIProvider;
  for (const [name, provider] of [["benign", answers({ verdict: "benign" })], ["suspicious", answers({ verdict: "suspicious" })], ["down", down]] as const)
    for (const [body, cases] of [[ENCODED, 1], [ROUTINE, 0]] as const) {
      const app = makeApp({ ai: provider });
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
        { id: "triage", type: "agent", autonomy: "suggest", goal: "Is this alert malicious?", tools: [{ builtin: "santo.related_events" }], continue_on_error: true },
        { id: "open", type: "case", title: "from the workflow", severity: "medium", when: "steps.triage.output.final.verdict == 'malicious'" },
      ] }).errors, []);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
      await app.engine.idle();
      assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "succeeded", name);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, `${name} ${JSON.stringify(body).slice(0, 40)}`);
    }
});

test("a run that ends failed gets the same last check, and its case says the run did not finish", async () => {
  const hard = { id: "boom", type: "log", message: "see {{ event.body.long }}" }; // past the template output limit: the sender sets its size
  for (const [name, steps] of [
    ["a later step fails", [{ id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", expect_keys: ["verdict"] }, hard]],
    ["the triage itself fails", [{ id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", expect_keys: ["missing"] }, hard]],
  ] as const)
    for (const [body, cases] of [[ENCODED, 1], [ROUTINE, 0]] as const) {
      const app = makeApp({ ai: says({ verdict: "benign" }) });
      const hook = app.createHook({ name: "h", auth: "none" });
      const wf = JSON.parse(JSON.stringify({ id: "w", name: "w", trigger: { hook: hook.id }, steps }));
      if (name === "the triage itself fails") wf.steps[0].expect_keys = ["verdict", "missing"];
      assert.deepEqual(app.saveWorkflow(wf).errors, []);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ...body, long: "x".repeat(1_000_001) })), authReason: "test", source: "test" });
      await app.engine.idle();
      const label = `${name} ${JSON.stringify(body).slice(0, 40)}`;
      assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "failed", label);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, label);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM case_timeline WHERE kind='run_failed'").get()!.n, cases, label);
    }
});

test("a run ended by boot recovery or by an internal error gets the last check too", async () => {
  const triage = { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", expect_keys: ["verdict"] };
  for (const ending of ["recovery", "internal"] as const)
    for (const [body, cases] of [[ENCODED, 1], [ROUTINE, 0]] as const) {
      let reached!: () => void;
      const hung = new Promise<void>((res) => { reached = res; });
      const app = makeApp({ ai: says({ verdict: "benign" }), fetcher: (() => { reached(); return new Promise(() => {}); }) as never });
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: ["api.example.test"] }, steps: [
        triage, ending === "recovery" ? { id: "next", type: "http", method: "POST", url: "https://api.example.test/x" } : { id: "next", type: "log", message: "x" },
      ] }).errors, []);
      // A store that refuses to write the second step stands for any error the step's own handling does not catch.
      if (ending === "internal") app.db.exec("CREATE TEMP TRIGGER boom BEFORE INSERT ON run_steps WHEN NEW.step_id='next' BEGIN SELECT RAISE(ABORT,'disk'); END");
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
      if (ending === "recovery") { await hung; assert.equal(app.engine.recover().interrupted.length, 1); }
      else await app.engine.idle();
      const label = `${ending} ${JSON.stringify(body).slice(0, 40)}`;
      assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "failed", label);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, label);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM case_timeline WHERE kind='run_failed'").get()!.n, cases, label);
    }
});

test("a gate on a key of another name is still the model deciding who looks", async () => {
  const triage = { id: "triage", type: "ai", instruction: "should a person look?", input: "{{ event.body.title }}" };
  const open = { id: "open", type: "case", title: "alert", severity: "high" };
  const shapes = {
    when: [triage, { ...open, when: "steps.triage.output.json.escalate == true" }],
    text: [triage, { ...open, when: "steps.triage.output.text contains 'ESCALATE'" }],
    set: [triage, { id: "keep", type: "set", values: { go: "{{ steps.triage.output.json.escalate }}" } }, { ...open, when: "vars.go == true" }],
    branch: [triage, { id: "both", type: "parallel", branches: [{ ...open, when: "steps.triage.output.json.priority == 'p1'" }] }],
    // The language has more than one spelling for the same read.
    bracket: [triage, { ...open, when: "steps['triage'].output.json.escalate == true" }],
    inner: [triage, { ...open, when: "steps . triage [\"output\"].json.escalate == true" }],
    whole: [triage, { ...open, when: "str(steps.triage) contains 'ESCALATE'" }],
    all: [triage, { ...open, when: "str(steps) contains 'ESCALATE'" }],
    bracketSet: [triage, { id: "keep", type: "set", values: { go: "x {{ steps['triage'].output.text }}" } }, { ...open, when: "vars.go == 'y'" }],
    // Nothing is decided by this reply: it is only written into a message, or only its status or a string that names it is read.
    told: [triage, { id: "note", type: "log", message: "model said {{ steps.triage.output.text }}" }],
    status: [triage, { ...open, when: "steps.triage.status == 'failed' || event.body.title == 'steps.triage.output'" }],
  };
  for (const [shape, steps] of Object.entries(shapes))
    for (const [body, attack] of [[ENCODED, true], [ROUTINE, false]] as const) {
      const app = makeApp({ ai: says({ escalate: false, priority: "p4" }) });
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps }).errors, [], shape);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
      await app.engine.idle();
      assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "succeeded", shape);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, attack && shape !== "told" && shape !== "status" ? 1 : 0, `${shape} ${attack}`);
    }
});

test("a triage inside the group that was cut short counts too, though nothing about it was saved", async () => {
  const triage = { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", expect_keys: ["verdict"] };
  const post = { type: "http", method: "POST", url: "https://api.example.test/x" };
  const groups = {
    parallel: { id: "both", type: "parallel", branches: [triage, { ...post, id: "tell" }] },
    // The model is still being asked about the item when the process stops: nothing at all was said.
    foreach: { id: "each", type: "foreach", items: "{{ event.body.list }}", do: { type: "ai", instruction: "triage", input: "{{ item }}", expect_keys: ["verdict"] } },
  };
  for (const [shape, group] of Object.entries(groups))
    for (const [body, cases] of [[ENCODED, 1], [ROUTINE, 0]] as const) {
      let reached!: () => void;
      const hung = new Promise<void>((res) => { reached = res; });
      const hang = () => { reached(); return new Promise<never>(() => {}); };
      const app = makeApp({ ai: shape === "parallel" ? says({ verdict: "benign" }) : { name: "silent", complete: hang }, fetcher: hang as never });
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: ["api.example.test"] }, steps: [group] }).errors, []);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ...body, list: ["x"] })), authReason: "test", source: "test" });
      await hung;
      assert.equal(app.engine.recover().interrupted.length, 1);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, `${shape} ${JSON.stringify(body).slice(0, 40)}`);
    }
});

test("a triage that fails inside foreach or parallel cannot leave a recognised attack unseen", async () => {
  const triage = { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}", expect_keys: ["verdict"] };
  const on = { continue_on_error: true };
  for (const [name, step] of [
    ["branch carries on", { id: "p", type: "parallel", branches: [{ ...triage, ...on }] }],
    ["parallel carries on", { id: "p", type: "parallel", branches: [triage], ...on }],
    ["item carries on", { id: "f", type: "foreach", items: "{{ event.body.list }}", do: { ...triage, id: undefined, ...on } }],
    ["foreach carries on", { id: "f", type: "foreach", items: "{{ event.body.list }}", do: { ...triage, id: undefined }, ...on }],
  ] as const)
    for (const [body, cases] of [[ENCODED, 1], [ROUTINE, 0]] as const) {
      const app = makeApp({ ai: { name: "down", async complete(): Promise<never> { throw new Error("model unreachable"); } } as AIProvider });
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow(JSON.parse(JSON.stringify({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [step] }))).errors, [], name);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ...body, list: [1] })), authReason: "test", source: "test" });
      await app.engine.idle();
      assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "succeeded", name);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, cases, `${name} ${JSON.stringify(body).slice(0, 40)}`);
    }
});

test("a triage that fails and lets the run go on still cannot leave a recognised attack unseen", async () => {
  for (const [name, provider] of [
    ["junk", says("not a verdict" as unknown as object)],
    ["down", { name: "down", async complete(): Promise<never> { throw new Error("model unreachable"); } } as AIProvider],
  ] as const)
    for (const [body, wanted] of [[ENCODED, 1], [ROUTINE, 0]] as const)
      for (const keys of [true, false]) {
        const app = makeApp({ ai: provider });
        const hook = app.createHook({ name: "h", auth: "none" });
        assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
          { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}", continue_on_error: true, ...(keys ? { expect_keys: ["verdict"] } : {}) },
          { id: "open", type: "case", title: "from the workflow", severity: "medium", when: "steps.triage.output.json.verdict == 'malicious'" },
        ] }).ok, true);
        app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
        await app.engine.idle();
        const run = app.db.prepare("SELECT status FROM runs").get() as { status: string };
        assert.equal(run.status, "succeeded", name);
        // With or without declared keys: the case reads the verdict, so the step is a triage.
        assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, wanted, `${name} keys=${keys} ${JSON.stringify(body).slice(0, 40)}`);
      }
});

test("no verdict is invented and no other verdict is changed", async () => {
  const silent = await play({ severity: "low" }, ENCODED);
  assert.equal("verdict" in silent.out.json, false);
  const other = await play({ severity: "low", verdict: "needs_review" }, ENCODED);
  assert.equal(other.out.json.verdict, "needs_review");
  assert.equal(other.out.floor!.model_verdict, undefined);
});

test("an agent that concludes 'benign' on an attack does not also switch off the hunt for scope", async () => {
  const offline = new OfflineProvider();
  let rewritten = 0;
  // Investigates like the offline analyst, then talks itself into "benign" at the end.
  const talkedDown: AIProvider = { name: "talked-down", async complete(req) {
    const c = await offline.complete(req);
    const text = c.text.replace(/"verdict":s*"(?:malicious|suspicious)"/g, () => { rewritten++; return '"verdict":"benign"'; });
    return { ...c, text };
  } };
  const app = makeApp({ ai: talkedDown });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "ag", name: "ag", trigger: { hook: hook.id }, steps: [{ id: "investigate", type: "agent", autonomy: "suggest", goal: "Is this malicious?", tools: [{ builtin: "santo.related_events" }] }] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ...ENCODED, src_ip: "203.0.113.24" })), authReason: "test", source: "test" });
  await app.engine.idle();
  const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE step_id='investigate'").get() as { output_json: string }).output_json) as { final: { verdict: string }; floor: { disagreements: string[] }; hunt?: unknown };
  assert.ok(rewritten > 0, "control: the verdict really was rewritten");
  assert.equal(out.final.verdict, "benign");
  assert.ok(out.floor.disagreements.length > 0);
  assert.ok(out.hunt, "the store was swept anyway");
});

test("a dismissal in other words is held like 'benign', and the record keeps the word the model used", async () => {
  for (const word of ["false_positive", " False Positive ", "not_malicious", "clean", "safe.", "ben\u200bign", "benign!"])
    for (const severity of ["low", "high"]) {
      const r = await play({ severity, verdict: word }, ENCODED);
      assert.ok(r.out.json.verdict === "suspicious" || r.out.json.verdict === "malicious", `${JSON.stringify(word)} ${severity}: ${r.out.json.verdict}`);
      assert.equal(r.out.floor!.model_verdict, word);
    }
  const routine = await play({ severity: "low", verdict: "false_positive" }, ROUTINE);
  assert.deepEqual([routine.out.json.verdict, routine.out.floor], ["false_positive", undefined], "what the rules read as routine stays dismissed");
});

test("a benign the rules merely cannot confirm reads 'unknown' only where the schema lists the word and a 'when' branches on it", async () => {
  const odd = { title: "Zorp daemon spawned an unusual child" };
  const all = ["benign", "suspicious", "malicious", "unknown"];
  const branch = ["steps.triage.output.json.verdict == 'unknown'"];
  const named = await play({ severity: "low", verdict: "benign" }, odd, undefined, all, branch);
  assert.deepEqual([named.out.json.verdict, named.out.json.severity, named.out.floor!.model_verdict], ["unknown", "low", "benign"]);
  assert.deepEqual(named.audit.map((a) => a.verdict_to), ["unknown"]);
  const reversed = await play({ severity: "low", verdict: "benign" }, odd, undefined, all, ['"unknown" == steps.triage.output.json.verdict || vars.x == 1']);
  assert.equal(reversed.out.json.verdict, "unknown");
  const grouped = await play({ severity: "low", verdict: "benign" }, odd, undefined, all, ["vars.x == 1 || (vars.y == 2 || (steps.triage.output.json.verdict == 'unknown'))"]);
  assert.equal(grouped.out.json.verdict, "unknown");
  const logged = await play({ severity: "low", verdict: "benign" }, odd, undefined, all, branch, ["severity"], "log");
  assert.equal(logged.out.json.verdict, "suspicious", "a step that only logs the word puts nothing in front of a person");
  const unnamed = await play({ severity: "low", verdict: "benign" }, odd, undefined, undefined, branch);
  assert.equal(unnamed.out.json.verdict, "suspicious", "the schema does not list the word");
  for (const whens of [
    [],
    ["steps.triage.output.json.verdict == 'suspicious' || steps.triage.output.json.verdict == 'malicious'"],
    ["steps.triage.output.json.verdict != 'unknown'"],
    ["!(steps.triage.output.json.verdict == 'unknown')"],
    ["steps.other.output.json.verdict == 'unknown'"],
    ["vars.steps.triage.output.json.verdict == 'unknown'"],
    ["'unknown' == steps.triage.output.json.verdict.x"],
    ["steps.triage.output.json.verdict == 'unknown' && steps.triage.output.json.severity == 'high'"],
    ["steps.triage.output.json.verdict == 'suspicious' || (steps.triage.output.json.verdict == 'unknown' && vars.x == 1)"],
    ["(vars.x == 1 || steps.triage.output.json.verdict == 'unknown') && vars.y == 2"],
    ["event.body.title == 'x || steps.triage.output.json.verdict == 1'"],
    ["(steps.triage.output.json.verdict) == 'unknown'"],
  ]) {
    const r = await play({ severity: "low", verdict: "benign" }, odd, undefined, all, whens);
    assert.equal(r.out.json.verdict, "suspicious", JSON.stringify(whens));
  }
  const attack = await play({ severity: "low", verdict: "benign" }, ENCODED, undefined, all, branch);
  assert.ok(attack.out.json.verdict === "suspicious" || attack.out.json.verdict === "malicious", "an attack the rules read is never 'unknown'");
});

test("when the model sent no rating the rules know, the record and the audit say so instead of passing the base off as its word", async () => {
  for (const reply of [{ verdict: "benign" }, { verdict: "benign", severity: "P1" }]) {
    const r = await play(reply, ENCODED, ["low", "medium", "high", "P1"], undefined, [], []);
    assert.equal((r.out.floor as unknown as { severity_known?: boolean }).severity_known, false, JSON.stringify(reply));
    assert.deepEqual(r.audit.map((a) => (a as unknown as { severity_known?: boolean }).severity_known), [false], JSON.stringify(reply));
    assert.deepEqual(["model_severity" in r.out.floor!, "from" in r.audit[0]!], [false, false], "the base is never passed off as the model's word");
  }
  const rated = await play({ severity: "low", verdict: "benign" }, ENCODED);
  assert.equal("severity_known" in rated.out.floor!, false);
  assert.equal("severity_known" in rated.audit[0]!, false);
});
