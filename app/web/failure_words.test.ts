// A failed step's words must point at what is wrong. The inputs are the engine's own messages, produced by running it.
//   node --disable-warning=ExperimentalWarning --test web/failure_words.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function explainFailure"), to = src.indexOf("function stepWhy");
const explain = vm.runInNewContext(src.slice(from, to) + "\nexplainFailure", {}) as (e: string, def?: unknown) => string;

// What a real run records when the service answers `status`: the failed step's error, as the run page is given it.
async function answered(status: number, step: Record<string, unknown>, body: unknown = {}): Promise<string> {
  const app = makeApp({ dbPath: ":memory:", fetcher: (async () => ({ status, headers: {}, body: Buffer.from("{}"), truncated: false })) as never });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [step as never] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    return (app.db.prepare("SELECT error FROM run_steps WHERE run_id=? AND status='failed'").get(run) as { error: string }).error;
  } finally { app.db.close(); }
}

test("a server error does not read as nothing having happened, unless the call only reads", async () => {
  const post = { id: "s", type: "http", method: "POST", url: "https://edr.example.com/x", body: {} }, get = { id: "s", type: "http", url: "https://edr.example.com/x" };
  const err = await answered(500, post);
  assert.equal(err, "http 500");
  assert.equal(explain(err, post), "The remote API answered 500. A server error does not show that nothing happened: if this call changes something, check in the other system before it is sent again.");
  assert.doesNotMatch(explain(err, post), /keep going/);
  assert.equal(explain(err, get), "The remote API answered 500. It failed on its side.", "no method is a GET");
  assert.match(explain(err, { ...post, method: "head" }), /It failed on its side/);
  assert.match(explain(err, { type: "action" }), /does not show that nothing happened/);
  assert.match(explain(err), /does not show that nothing happened/, "a call that is not known may change something");
  assert.equal(explain("http 404", get), 'The remote API answered 404. If that answer is expected, turn on "keep going on a non-2xx response" for this step.');
  assert.equal(explain("http 401", { type: "action" }), "The remote API answered 401. Check the pack's settings and secrets, and the values this step sends.");
  assert.equal(explain("http 401"), "The remote API answered 401.");
});

test("an error inside a loop is worded like one outside it, after the call it came from", async () => {
  const loop = { id: "each", type: "foreach", items: "{{ event.body.ids }}", do: { id: "one", type: "http", method: "DELETE", url: "https://edr.example.com/x" } };
  const err = await answered(503, loop, { ids: [1] });
  assert.equal(err, "item 0: http 503");
  assert.match(explain(err, loop), /^item 0: The remote API answered 503\. A server error does not show/);
  const both = { id: "p", type: "parallel", branches: [{ id: "look", type: "http", url: "https://edr.example.com/x" }] };
  const branch = await answered(502, both);
  assert.equal(branch, "look: http 502");
  assert.equal(explain(branch, both), "look: The remote API answered 502. It failed on its side.");
  assert.equal(explain("item 0: something new", loop), "item 0: something new", "words it does not know are left whole");
  assert.equal(explain("nobody: http 502", both), "nobody: http 502", "a prefix that names no call is not guessed at");
});

test("an approved loop stopped because a request changed is said in words", () => {
  const raw = /new Error\("(changed_midway: [^"]+)"\)/.exec(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "server", "engine", "engine.ts"), "utf8"))?.[1];
  assert.ok(raw, "the engine's sentence");
  const words = explain(raw, { type: "foreach", do: { type: "action" } });
  assert.match(words, /^A request changed after it was approved, after some of this step's calls had gone out\. Nothing more was sent/);
  assert.doesNotMatch(words, /changed_midway/);
});

async function failure(url: string, event: unknown, setup: (app: ReturnType<typeof makeApp>) => void = () => {}, allow?: string[]): Promise<string> {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    setup(app);
    const hook = app.createHook({ name: "h", auth: "none" });
    const def = { id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "http" as const, method: "GET", url }] };
    if (allow) Object.assign(def, { egress: { allow } });
    const saved = app.saveWorkflow(def);
    assert.deepEqual(saved.errors, []);
    const r = await app.engine.dryRun(def, { id: "evt_test", hook: hook.id, received_at: 0, headers: {}, body: event, source: "test" } as never);
    return r.steps.find((s) => s.id === "ask")?.error ?? r.error ?? "";
  } finally { app.db.close(); }
}

test("a secret outside its limit is said to be the limit, with where to change it", async () => {
  const err = await failure("https://edr.example.com/a?k={{ secrets.EDR_TOKEN }}", {}, (app) => { app.secrets.set("EDR_TOKEN", "made-up"); app.secrets.vault.setScopes("EDR_TOKEN", { workflows: ["other"] }); });
  assert.match(err, /^expression: secret EDR_TOKEN is not available to workflow w$/);
  assert.equal(explain(err), "The limit on the secret EDR_TOKEN does not include this workflow, so this step sent nothing. An admin can change the limit under Settings, Secrets, Limit.");
  assert.match(explain("expression: secret EDR_TOKEN is not available to pack edr"), /does not include this pack or workflow/);
});

test("a value that would move a request is said to be that, naming the template and not the field names", async () => {
  const err = await failure("https://edr.example.com/hosts/{{ event.body.id }}/sessions", { id: ".." });
  assert.match(err, /^expression: url: /);
  const words = explain(err);
  assert.match(words, /^Nothing was sent: what \{\{ +event\.body\.id +\}\} put into the web address/);
  assert.doesNotMatch(words, /field names in the builder/);
});

test("a missing secret is named, and any other expression error keeps the field-name advice", () => {
  assert.equal(explain("expression: unknown secret EDR_TOKEN"), "The secret EDR_TOKEN that this step uses does not exist. Add it under Settings.");
  assert.equal(explain("expression: unknown secret API_KEY (set it for pack edr)"), "The secret API_KEY that this step uses does not exist. Add it under Settings.");
  assert.match(explain("expression: unknown function nope"), /Check the field names in the builder/);
});

test("a host that is not allowed is said to be that, with the host; a private address keeps its own words", async () => {
  const off = await failure("https://{{ event.body.host }}/x", { host: "other.example.net" }, () => {}, ["edr.example.com"]);
  assert.match(off, /^egress_blocked \(not_allowlisted\): /);
  assert.match(explain(off), /^Blocked by egress control: egress to other\.example\.net:443 is not on the allowlist\. If that destination is right/);
  assert.match(explain("egress_blocked (metadata_address): blocked metadata/link-local address 169.254.169.254"), /private or a cloud metadata endpoint/);
  assert.match(explain("egress_blocked (private_address): blocked address 127.0.0.1 [pack edr]"), /private or a cloud metadata endpoint/);
  assert.equal(explain("egress_blocked (redirects): too many redirects [pack edr]"), "Blocked by egress control: too many redirects.");
  assert.doesNotMatch(explain("input_invalid: private_note is required"), /private or a cloud metadata|egress/);
});

test("a value the action's rules refuse is said to be that, and blank is explained", () => {
  assert.equal(explain("input_invalid: input.user: blank"), 'This call was not sent: SANTO holds every value to the action\'s rules before sending it, and these did not pass: input.user: blank. "blank" means only spaces or invisible characters. Look at what the step puts there, often a field of the event.');
  assert.doesNotMatch(explain("input_invalid: input.n: expected integer, got string; input.blankness: shorter than 1"), /invisible/);
  assert.match(explain("item 2: input_invalid: input.n: a whole number too large to hold exactly", { type: "foreach", do: { type: "action" } }), /^item 2: This call was not sent: .*too large to hold exactly/);
});

test("the engine really says input_invalid for a value of only spaces, and sends nothing", async () => {
  let sent = 0;
  const app = makeApp({ dbPath: ":memory:", fetcher: (async () => { sent++; return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; }) as never });
  try {
    const entry = [...app.packs.byId.values()].flatMap((p) => Object.entries(p.actions).map(([name, a]) => ({ ref: `${p.id}.${name}`, a }))).find(({ a }) => {
      const props = a.input_schema?.properties ?? {}, need = a.input_schema?.required ?? [];
      return need.length === 1 && props[need[0]!]?.type === "string" && !props[need[0]!]?.format && (props[need[0]!]?.minLength ?? 0) === 1 && !a.requires_approval;
    });
    assert.ok(entry, "a shipped action that needs one non-empty text and no approval");
    const field = entry.a.input_schema!.required![0]!;
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "s", type: "action", action: entry.ref, input: { [field]: "{{ event.body.v }}" } } as never] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ v: "   " })), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const err = (app.db.prepare("SELECT error FROM run_steps WHERE run_id=? AND status='failed'").get(run) as { error: string }).error;
    assert.equal(err, `input_invalid: input.${field}: blank`);
    assert.equal(sent, 0);
    assert.match(explain(err, { type: "action" }), /^This call was not sent: .* input\.[A-Za-z_]+: blank\./);
  } finally { app.db.close(); }
});
