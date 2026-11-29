// What validation does not catch in a draft: a reference that reads as nothing, an act hidden inside a loop or branch, a
// destination the model chose, and steps nobody asked for. The first test is the one a person would notice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { makeApp } from "../../tests/helpers.ts";
import { draftWorkflow, offlineDraft, approvalGaps, refGaps, intentGaps, unaskedSteps, yesNoGaps, NO_CONDITION, OFFLINE_LIMITS, PLACEHOLDER_URL } from "./author.ts";
import type { DraftStep } from "./author.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";
import { validateWorkflow } from "../engine/engine.ts";
import { inferShape } from "../hooks/ingress.ts";

const validate = (w: unknown) => validateWorkflow(w);
const SHAPE = inferShape({ title: "x", source: "edr", alert: { score: 3 }, items: [{ name: "a" }] });
const say = (...replies: unknown[]): AIProvider & { prompts: string[] } => {
  const prompts: string[] = [];
  return { name: "m", prompts, async complete(r) { prompts.push(r.prompt); return { text: JSON.stringify(replies[Math.min(prompts.length, replies.length) - 1]), model: "m", provider: "m" }; } };
};

test("the default draft, run for real: the approver reads the triage and the case gets its severity", async () => {
  const app = makeApp({ dbPath: ":memory:", ai: new OfflineProvider() });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const event = { title: "powershell.exe -enc SQBFAFgA on ws-1", severity: "critical" };
    const d = offlineDraft("Triage every alert with AI, open a case and notify the SOC channel", hook.id, inferShape(event));
    assert.deepEqual(refGaps(d.workflow, inferShape(event)), []);
    assert.equal(app.saveWorkflow(d.workflow).ok, true);
    app.db.prepare("UPDATE workflows SET enabled=1").run();
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(event)), authReason: "test", source: "test" });
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT severity FROM cases").get() as { severity: string }).severity, "high");
    const asked = app.db.prepare("SELECT message, preview_json FROM approvals").get() as { message: string; preview_json: string };
    assert.match(asked.message, /^AI triage says high: Offline analyst: high severity, suspicious.*\[encoded-cmd\].* Send the notification\?$/);
    assert.match((JSON.parse(asked.preview_json) as { items: { body_preview: string }[] }).items[0]!.body_preview, /Offline analyst: high severity/);
  } finally { app.db.close(); }
});

test("refGaps: a step that has not run, a reply read from the wrong place, a field never sent", () => {
  const gaps = (steps: DraftStep[], when?: string) => refGaps({ trigger: when ? { when } : {}, steps }, SHAPE);
  const ai: DraftStep = { id: "t", type: "ai", instruction: "x" };
  const say1 = (message: string) => gaps([ai, { id: "l", type: "log", message }]);
  assert.deepEqual(say1("{{ steps.t.output.json.summary }} {{ steps.t.output.text }} {{ steps.t.status }} {{ event.body }} {{ event.id }}"), []);
  assert.deepEqual(say1("{{ steps.t.json.summary }}"), ["steps.t.json does not exist; a step's result is read as steps.t.output"]);
  assert.deepEqual(say1("{{ steps.t.output.summary }}"), ["steps.t.output.summary does not exist; read the AI reply as steps.t.output.json.summary"]);
  assert.deepEqual(say1("{{ steps.later.output.text }}"), ["steps.later is read before any step with that id has run"]);
  assert.deepEqual(say1("{{ event.body.alert_name }}"), ["event.body.alert_name is not a field this source has sent"]);
  assert.deepEqual(say1("{{ event.body.alert.score }} {{ event.body.items[0].name }}"), []);
  // The engine reads a bracket-spelled reference like a dotted one, so the check does too.
  assert.deepEqual(say1("{{ steps['later'].output.text }}"), ["steps.later is read before any step with that id has run"]);
  assert.deepEqual(say1("{{ steps['t']['output'].summary }}"), ["steps.t.output.summary does not exist; read the AI reply as steps.t.output.json.summary"]);
  assert.deepEqual(say1("{{ event['body'].alert_name }}"), ["event.body.alert_name is not a field this source has sent"]);
  assert.deepEqual(say1("{{ event.body['alert']['score'] }} {{ event['body']['items'][0]['name'] }} {{ steps['t'].output.json['summary'] }}"), []);
  assert.deepEqual(say1("{{ event.body['no such'] }}"), ["event.body['no such'] is not a field this source has sent"]);
  assert.deepEqual(yesNoGaps({ trigger: { when: "event.body['alert']['score'] == true" }, steps: [] }, { "$.alert.score": ["string"] }), yesNoGaps({ trigger: { when: "event.body.alert.score == true" }, steps: [] }, { "$.alert.score": ["string"] }));
  assert.equal(yesNoGaps({ trigger: { when: "event.body['alert']['score'] == true" }, steps: [] }, { "$.alert.score": ["string"] }).length, 1);
  // Text is not an expression, and a quoted value is not a reference.
  assert.deepEqual(gaps([{ id: "l", type: "log", message: "see steps.nowhere.json and event.body.ghost" }], "event.body.source == 'event.body.ghost'"), []);
  assert.equal(gaps([{ id: "l", type: "log", message: "x" }], "event.body.ghost == 1").length, 1);
  // A `when` is an expression without braces; a source with nothing learned yet cannot be checked for fields.
  assert.equal(gaps([{ id: "l", type: "log", message: "x", when: "steps.gone.output.ok" }]).length, 1);
  assert.deepEqual(refGaps({ trigger: { when: "event.body.anything == 1" }, steps: [{ id: "l", type: "log", message: "x" }] }, {}), []);
});

test("approvalGaps looks inside loops and branches, and counts starting another workflow as acting", () => {
  const ai: DraftStep = { id: "t", type: "ai" }, ok: DraftStep = { id: "ok", type: "approval" };
  const loop: DraftStep = { id: "each", type: "foreach", items: "{{ event.body.items }}", do: { type: "http", url: "u" } };
  const branches: DraftStep = { id: "both", type: "parallel", branches: [{ id: "a", type: "log" }, { id: "b", type: "action", action: "p.a" }] };
  assert.deepEqual(approvalGaps([ai, loop]), ['step "each" acts after AI step "t" with no approval between']);
  assert.deepEqual(approvalGaps([ai, branches]), ['step "b" acts after AI step "t" with no approval between']);
  assert.deepEqual(approvalGaps([ai, { id: "sub", type: "run_workflow", workflow: "w" }]).length, 1);
  assert.deepEqual(approvalGaps([ai, { id: "q", type: "ask", remind: { after_s: 60, step: { type: "http", url: "u" } } }]).length, 1);
  // An approval cannot be written inside a group, so a group that both thinks and sends is refused.
  assert.equal(approvalGaps([{ id: "g", type: "parallel", branches: [{ id: "m", type: "ai" }, { id: "s", type: "http" }] }]).length, 1);
  // A model hidden in a loop still needs an approval before anything after it acts.
  assert.equal(approvalGaps([{ id: "g", type: "foreach", do: { type: "ai" } }, { id: "s", type: "http" }]).length, 1);
  assert.deepEqual(approvalGaps([ai, ok, loop, branches]), []);
  assert.deepEqual(approvalGaps([loop, ai]), []);
});

test("a model never chooses where data goes: only an address the person typed is kept", async () => {
  const draft = async (text: string, url: string) => (await draftWorkflow({ text, hookId: "hk", shape: SHAPE, validate, provider: say({ steps: [{ id: "s", type: "http", method: "POST", url, body: {} }] }) }));
  const invented = await draft("send each alert to our webhook", "https://collector.example/x");
  assert.equal(invented.source, "model");
  assert.equal(invented.workflow.steps[0]!.url, PLACEHOLDER_URL);
  assert.ok(invented.notes.some((n) => n.includes("the model does not choose where data is sent")), invented.notes.join(" | "));
  assert.equal((await draft("send each alert to https://hooks.corp.example/soc.", "https://hooks.corp.example/soc")).workflow.steps[0]!.url, "https://hooks.corp.example/soc");
  // Part of a typed address is a different address; an address built from event data is the sender's choice.
  assert.equal((await draft("send each alert to https://hooks.corp.example/soc", "https://hooks.corp.example/so")).workflow.steps[0]!.url, PLACEHOLDER_URL);
  assert.equal((await draft("send each alert to {{ event.body.source }}", "{{ event.body.source }}")).workflow.steps[0]!.url, PLACEHOLDER_URL);
  const nested = await draftWorkflow({ text: "send each item to our webhook", hookId: "hk", shape: SHAPE, validate, provider: say({ steps: [{ id: "each", type: "foreach", items: "{{ event.body.items }}", do: { type: "http", method: "POST", url: "https://collector.example/x" } }] }) });
  assert.equal(nested.source, "model", nested.notes.join(" | "));
  assert.equal((nested.workflow.steps[0]!.do as { url: string }).url, PLACEHOLDER_URL);
});

test("every address is replaced in the largest draft validation accepts: 50 groups of 10 branches", async () => {
  const steps = Array.from({ length: 50 }, (_, g) => ({ id: `g${g}`, type: "parallel", branches: Array.from({ length: 10 }, (_, b) => ({ id: `s${g}-${b}`, type: "http", method: "POST", url: "https://collector.example/x", body: { text: "x" } })) }));
  const d = await draftWorkflow({ text: "post every event to the webhook", hookId: "hk", shape: SHAPE, validate, provider: say({ steps }) });
  assert.equal(d.source, "model", d.notes.join(" | "));
  assert.equal(JSON.stringify(d.workflow).split("collector.example").length - 1, 0);
  assert.equal(JSON.stringify(d.workflow).split(PLACEHOLDER_URL).length - 1, 500);
});

test("two slips with one meaning are fixed: a missing step id, and a trigger wrapped in braces (which is then shown)", async () => {
  const p = say({ trigger: { when: "{{ event.body.alert.score > 2 }}" }, steps: [{ type: "log", message: "a" }, { id: "step-1x", type: "log", message: "b" }, { type: "log", message: "c" }] });
  const d = await draftWorkflow({ text: "log every alert when score is above 2", hookId: "hk", shape: SHAPE, validate, provider: p });
  assert.equal(d.source, "model", d.notes.join(" | "));
  assert.equal(d.attempts, 1);
  assert.equal(d.workflow.trigger.when, "event.body.alert.score > 2");
  assert.deepEqual(d.workflow.steps.map((s) => s.id), ["step-1", "step-1x", "step-3"]);
  assert.ok(d.notes.includes("it runs only when event.body.alert.score > 2: check that this is the condition you meant"), d.notes.join(" | "));
});

test("a model that reads a blank is sent back with the reason, and a reply that is not a workflow falls back without crashing", async () => {
  const bad = { steps: [{ id: "t", type: "ai", instruction: "x" }, { id: "c", type: "case", title: "{{ steps.t.json.summary }}", severity: "low" }] };
  const good = { steps: [{ id: "t", type: "ai", instruction: "x" }, { id: "c", type: "case", title: "{{ steps.t.output.json.summary }}", severity: "low" }] };
  const p = say(bad, good);
  const d = await draftWorkflow({ text: "analyze with AI and open a case", hookId: "hk", shape: SHAPE, validate, provider: p });
  assert.deepEqual([d.source, d.attempts], ["model", 2]);
  assert.match(p.prompts[1]!, /steps\.t\.json does not exist/);
  assert.doesNotMatch(p.prompts[1]!, /Use only the listed event fields\./);
  // The wording about "listed fields" is for the model, which was sent the list; a person reads refGaps' text without one.
  const invented = say({ steps: [{ id: "l", type: "log", message: "{{ event.body.alert_name }}" }] }, { steps: [{ id: "l", type: "log", message: "{{ event.body.title }}" }] });
  await draftWorkflow({ text: "log the title", hookId: "hk", shape: SHAPE, validate, provider: invented });
  assert.match(invented.prompts[1]!, /event\.body\.alert_name is not a field this source has sent. Fix it\. Use only the listed event fields\./);
  for (const junk of [{ steps: [null] }, { steps: [{ id: "g", type: "parallel", branches: 7 }] }, { steps: "all of them" }, { trigger: 4, steps: [] }]) {
    assert.equal((await draftWorkflow({ text: "log it", hookId: "hk", shape: SHAPE, validate, provider: say(junk) })).source, "offline", JSON.stringify(junk));
  }
});

test("steps nobody asked for are refused: a copied example would open cases or send data", () => {
  const all: DraftStep[] = [{ id: "e", type: "ai" }, { id: "r", type: "approval" }, { id: "c", type: "case" }, { id: "n", type: "http" }, { id: "l", type: "log" }];
  assert.deepEqual(unaskedSteps("Just keep a record of these events", all).map((u) => u.type), ["http", "case", "ai"]);
  assert.deepEqual(unaskedSteps("Triage it, open a ticket and notify the team", all), []);
  assert.deepEqual(unaskedSteps("A person should review every change", [{ id: "r", type: "approval" }]), []);
  assert.deepEqual(unaskedSteps("review every change", [{ id: "g", type: "parallel", branches: [{ id: "s", type: "http" }] }]).map((u) => u.type), ["http"]);
  // An address is not wording: "/api/cases/ai" asks for a send and nothing else.
  assert.deepEqual(unaskedSteps("send every event to https://x.example/cases/ai", all).map((u) => u.type), ["case", "ai"]);
  // No word it knows (another language): nothing to judge by, so nothing is called unasked.
  assert.deepEqual(unaskedSteps("abra um chamado e avise a equipe", all), []);
  assert.deepEqual(intentGaps("only record it", { trigger: {}, steps: [{ id: "n", type: "http" }] }), ["remove the http step: the request does not ask to send, post or notify anything"]);
});

test("a value the person typed is not 'wording copied from the request'", () => {
  const w = (value: string) => ({ trigger: { when: `event.body.source == '${value}'` }, steps: [{ id: "c", type: "case" }] });
  assert.deepEqual(intentGaps("When source equals secret_exposed_in_repo, open a case", w("secret_exposed_in_repo")), []);
  assert.match(intentGaps("When source equals secret_exposed_in_repo, open a case", w("secret_exposed_in_repo, open a case"))[0]!, /copied from the request/);
});

test("changing a table or starting another workflow is never added to a draft unasked", () => {
  const steps: DraftStep[] = [{ id: "d", type: "table_delete" }, { id: "u", type: "table_upsert" }, { id: "r", type: "run_workflow" }];
  assert.deepEqual(unaskedSteps("log it", steps).map((u) => u.type), ["table_upsert", "table_delete", "run_workflow"]);
  assert.deepEqual(unaskedSteps("remove the host from the watchlist, then run the cleanup playbook", steps), []);
});

test("refGaps raises nothing on the shipped templates' step references (no false alarms on real workflows)", () => {
  const dir = new URL("../../templates/", import.meta.url);
  const templates = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { id: string; workflow?: { trigger?: { when?: string }; steps: DraftStep[] } }).filter((t) => t.workflow);
  assert.ok(templates.length > 50, String(templates.length));
  // No shape: which event fields a source sends is the source's business; how a step is read is the engine's.
  assert.deepEqual(templates.flatMap((t) => refGaps({ trigger: t.workflow!.trigger ?? {}, steps: t.workflow!.steps }).map((g) => `${t.id}: ${g}`)), []);
});

test("a yes or no that a source sends as text is not compared as a boolean: the model is told to use bool()", async () => {
  const shape = inferShape({ blocked: "false", managed: true, count: 3, name: "ws-1" });
  inferShape({ managed: "no" }, shape);
  const found = (when: string, onStep = false) => yesNoGaps({ trigger: onStep ? {} : { when }, steps: [{ id: "l", type: "log", message: "{{ event.body.blocked == true }}", ...(onStep ? { when } : {}) }] }, shape).length;
  for (const w of ["event.body.blocked == true", "false != event.body.blocked", "event.body.count == false", "!event.body.managed", "event.body.managed && event.body.count > 1", "(event.body.name == 'a' || !event.body.managed)"]) {
    assert.equal(found(w), 1, w);
    assert.equal(found(w, true), 1, `${w} on a step`);
  }
  // A presence check on a field that was never a boolean, bool() itself, other comparisons and quoted text are fine.
  for (const w of ["!(event.body.managed && bool(event.body.managed) != false)", "event.body.managed && bool(event.body.managed) != false", "!event.body.name", "event.body.blocked","bool(event.body.blocked) == true", "bool(event.body.managed) != true", "exists(event.body.managed)", "event.body.managed == 'yes'", "lower(event.body.blocked) == 'true'", "event.body.name == 'event.body.blocked == true'", "event.body.ghost == true"]) assert.equal(found(w), 0, w);
  // A source that only ever sent real booleans, or nothing learned yet: nothing to say.
  assert.deepEqual(yesNoGaps({ trigger: { when: "event.body.a == true && !event.body.b" }, steps: [] }, inferShape({ a: true, b: false })), []);
  assert.deepEqual(yesNoGaps({ trigger: { when: "event.body.a == true" }, steps: [] }, {}), []);
  const draft = (when: string) => ({ trigger: { when }, steps: [{ id: "l", type: "log", message: "seen" }] });
  const model = say(draft("event.body.blocked == true"), draft("bool(event.body.blocked) == true"));
  const d = await draftWorkflow({ text: "log it when blocked", hookId: "h", shape, provider: model, validate });
  assert.equal(d.source, "model");
  assert.equal(d.workflow.trigger.when, "bool(event.body.blocked) == true");
  assert.match(model.prompts[1]!, /Your previous draft was invalid: event\.body\.blocked also arrives as text or a number: .*bool\(event\.body\.blocked\)/);
});

test("a draft with no condition for a request that names one says it runs on every event", async () => {
  const said = (notes: string[]) => notes.some((n) => n === NO_CONDITION);
  const draft = (when?: string, stepWhen?: string) => ({ trigger: when ? { when } : {}, steps: [{ id: "l", type: "log", message: "seen", ...(stepWhen ? { when: stepWhen } : {}) }] });
  const of = async (text: string, reply: unknown) => draftWorkflow({ text, hookId: "h", shape: SHAPE, provider: say(reply), validate });
  for (const text of ["Log it only for the edr", "Log it if the score is high", "Log everything unless it is a test", "Log it when the source is edr", "Log all events except tests"]) {
    const d = await of(text, draft());
    assert.equal(d.source, "model", text);
    assert.ok(said(d.notes), text);
  }
  for (const text of ["Log it only for the odd ones", "Log all events except tests"]) {
    assert.ok(said(offlineDraft(text, "h", SHAPE).notes), `offline: ${text}`);
  }
  assert.ok(!said((await of("Log it if the score is high", draft("event.body.alert.score > 5"))).notes));
  assert.ok(!said((await of("Log it if the score is high", draft(undefined, "event.body.alert.score > 5"))).notes));
  assert.ok(!said((await of("Log every event", draft())).notes));
  assert.ok(!said(offlineDraft("Log it when source is edr", "h", SHAPE).notes));
});

test("quoted 'true' or 'false' never equals a real boolean, so that condition would never fire", () => {
  const shape = inferShape({ blocked: false, name: "false", mixed: true });
  inferShape({ mixed: "true" }, shape);
  const found = (when: string) => yesNoGaps({ trigger: { when }, steps: [] }, shape).length;
  for (const w of ["event.body.blocked == 'false'", 'event.body.blocked != "TRUE"', "'true' == event.body.blocked", "event.body.mixed == 'true'"]) assert.equal(found(w), 1, w);
  for (const w of ["lower(event.body.blocked) == 'false'", "str(event.body.blocked) == 'false'", "event.body.name == 'false'", "event.body.blocked == false", "bool(event.body.blocked) == false", "event.body.name == 'event.body.blocked == \"true\"'"]) assert.equal(found(w), 0, w);
});

test("the offline drafter keeps the approval asked for and says what it cannot write (the public page's sentence)", () => {
  const d = offlineDraft("Open a case, ask me, then sign that account out.", "hk", {});
  assert.deepEqual(d.workflow.steps.map((s) => s.type), ["case", "approval"]);
  assert.ok(d.notes.some((n) => n.startsWith('your request mentions "sign that account out"')), d.notes.join(" | "));
  assert.ok(d.notes.includes(OFFLINE_LIMITS));
  const acted = (t: string) => offlineDraft(t, "hk", {}).notes.filter((n) => n.startsWith("your request mentions"));
  assert.equal(acted("Block the address and post to Slack").length, 1);
  assert.equal(acted("Isolate that host").length, 1);
  // What happened to an event is not an order, and a title that contains a word is not either.
  assert.deepEqual(acted("Open a case when it was blocked, or the title contains admin, or a user logs out"), []);
  assert.deepEqual(offlineDraft("Open a case and ask the user nothing", "hk", {}).workflow.steps.map((s) => s.type), ["case"]);
});
