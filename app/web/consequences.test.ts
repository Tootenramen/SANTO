// The approval card's "If you approve" list is what a person reads before an action goes out. It once skipped pack
// actions and said "Nothing else happens" above an approval that isolated a host. This pins it to the engine's step
// types: a new type fails here until the console can describe it.
//   node --disable-warning=ExperimentalWarning --test web/consequences.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { STEP_TYPES } from "../server/engine/engine.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "70_approvals.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const secretRefs"), to = src.indexOf("ROUTES.approvals = {");
type Line = { t: string; d?: string; danger?: boolean };
const consequences = vm.runInNewContext(`const wfName = (id) => id;\n${src.slice(from, to)}\nconsequences`) as (defs: Record<string, unknown>[], fromIdx: number) => Line[];
const after = (...steps: Record<string, unknown>[]) => consequences([{ type: "approval" }, ...steps], 0);

test("every engine step type has its own line after an approval", () => {
  assert.ok(STEP_TYPES.length >= 16, String(STEP_TYPES.length));
  for (const type of STEP_TYPES) {
    const out = after({ id: "s", type, do: { type: "log" }, branches: [{ type: "log" }] });
    assert.equal(out.length, 1, type);
    assert.doesNotMatch(out[0]!.t, /Finishes the run|cannot describe/, type);
  }
});

test("a pack action is named and marked as acting, also inside a loop or a branch", () => {
  const act = { type: "action", action: "edr.isolate_host", input: { ip: "x" } };
  for (const step of [act, { type: "foreach", do: act }, { type: "parallel", branches: [{ type: "log" }, act] }]) {
    const [line] = after(step);
    assert.match(line!.t, /edr\.isolate_host/, step.type);
    assert.equal(line!.danger, true, step.type);
  }
});

test("an unknown step type is named and marked as acting; only a truly empty tail says nothing else happens", () => {
  const [line] = after({ type: "teleport" });
  assert.match(line!.t, /teleport/);
  assert.equal(line!.danger, true);
  assert.equal(after()[0]!.t, "Finishes the run");
});

test("hidden characters are shown, not obeyed, in text on screen", () => {
  const core = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8");
  const a = core.indexOf("const span = "), b = core.indexOf("function add(");
  const shown = vm.runInNewContext(`${core.slice(a, b)}\nshown`) as (s: unknown) => string;
  const rlo = String.fromCharCode(0x202e), ls = String.fromCharCode(0x2028), iso = String.fromCharCode(0x2067);
  assert.equal(shown(`host ${rlo}moc.live`), "host [U+202E]moc.live");
  assert.equal(shown(`ok${ls}Evidence:\rnone${iso}`), "ok[U+2028]Evidence:[U+000D]none[U+2067]");
  assert.equal(shown("two\r\nlines\nand ünïcode עברית"), "two\r\nlines\nand ünïcode עברית");
});

test("characters drawn as nothing are shown, so a look-alike word is not the word", () => {
  const core = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8");
  const a = core.indexOf("const span = "), b = core.indexOf("function add(");
  const shown = vm.runInNewContext(`${core.slice(a, b)}\nshown`) as (s: unknown) => string;
  const u = String.fromCodePoint;
  for (const code of [0xad, 0x61c, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2060, 0x2064, 0xfeff, 0xe0001, 0xe0061, 0xe007f]) {
    const name = `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
    assert.equal(shown(`ad${u(code)}min`), `ad${name}min`, name);
  }
  assert.equal(shown(`admin${u(0x200d, 0x200d, 0x200d)}`), "admin[U+200D][U+200D][U+200D]", "a run beside a letter is marked whole");
  // real text keeps its joiners: a family emoji, Persian, and the flag of England
  const family = u(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467), persian = u(0x645, 0x6cc, 0x200c, 0x62e), england = u(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f);
  for (const same of [family, persian, england, "plain admin", u(0x2764, 0xfe0f)]) assert.equal(shown(same), same);
  // a variation selector after a Latin letter or a digit is drawn as nothing too
  for (const code of [0xfe00, 0xfe0f, 0xe0100]) assert.equal(shown(`admin${u(code)}`), `admin[U+${code.toString(16).toUpperCase()}]`, String(code));
  // real uses stay: a keycap, a tick drawn as emoji with a letter right after it, a heart on fire, an ideograph variant
  for (const same of [u(0x31, 0xfe0f, 0x20e3), `${u(0x2714, 0xfe0f)}a`, u(0x2764, 0xfe0f, 0x200d, 0x1f525), u(0x845b, 0xe0100)]) assert.equal(shown(same), same);
  assert.equal(shown(`x ${u(0x2714)}${u(0xfe01, 0xfe02, 0xfe03)}`), `x ${u(0x2714)}[U+FE01][U+FE02][U+FE03]`, "three in a row are not text anywhere");
  assert.equal(shown(`ad${u(0x200b).repeat(9)}min${u(0x200d).repeat(5000)}`), "ad[9 characters that cannot be seen]min[4096 characters that cannot be seen][904 characters that cannot be seen]");
  // tags after a black flag that do not make a flag are still invisible text
  assert.match(shown(u(0x1f3f4, 0xe0061, 0xe0064, 0xe006d, 0xe0069, 0xe006e, 0xe0020, 0xe0078, 0xe007f)), /\[U\+E0061\]/);
});

test("what a sender chooses cannot make a draw slow", () => {
  const core = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8");
  const a = core.indexOf("const span = "), b = core.indexOf("function add(");
  const shown = vm.runInNewContext(`${core.slice(a, b)}\nshown`) as (s: unknown) => string;
  const u = String.fromCodePoint;
  // as much of a stored text as the event view shows, in the shapes that cost the most
  for (const [what, hostile] of [
    ["a run of joiners with nothing Latin beside it", u(0x200d).repeat(200_000)],
    ["a run that ends in a letter", `${u(0x200c).repeat(199_999)}x`],
    ["many short runs", ` ${u(0x200d, 0x200c)}`.repeat(66_000)],
    ["unfinished flags", u(0x1f3f4, 0xe0061, 0xe0061).repeat(40_000)],
  ] as const) {
    const t = performance.now();
    shown(hostile);
    const ms = performance.now() - t;
    assert.ok(ms < 2000, `${what}: ${Math.round(ms)} ms`);
  }
});

test("millions of unseen characters in a row do not stop a draw", () => {
  const core = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8");
  const a = core.indexOf("const span = "), b = core.indexOf("function add(");
  const shown = vm.runInNewContext(`${core.slice(a, b)}\nshown`) as (s: unknown) => string;
  for (const code of [0x200d, 0xfe01, 0x200b]) {
    const out = shown(`admin${String.fromCodePoint(code).repeat(9_000_000)}`);
    assert.ok(out.startsWith("admin[4096 characters that cannot be seen]") || out === "admin[9000000 characters that cannot be seen]", out.slice(0, 60));
    assert.ok(out.length < 200_000, `${out.length}`);
  }
});

test("a re-approval after a changed request lists that very step first", () => {
  const forApproval = vm.runInNewContext(`const wfName = (id) => id;
const parseJ = () => null;
${src.slice(from, to)}
consequencesFor`) as (defs: Record<string, unknown>[], a: { kind: string; step_idx: number }) => Line[];
  const defs = [{ type: "approval" }, { type: "http", method: "POST", url: "https://x.example.com/block" }, { type: "log" }];
  assert.equal(forApproval(defs, { kind: "rebind", step_idx: 1 })[0]!.t, "Sends POST to https://x.example.com/block");
  assert.equal(forApproval(defs, { kind: "step", step_idx: 0 }).length, 2);
});

// The "review before enabling an AI draft" dialog has the same duty: everything that can leave, wherever it is nested.
const wf = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "50_workflows.js"), "utf8").replace(/\r\n/g, "\n");
const dFrom = wf.indexOf("function destinations("), dTo = wf.indexOf("async function reviewDestinations");
type Dest = { http: { step: string }[]; actions: { step: string; action: string; agent?: string }[]; starts: { step: string }[] };
const destinations = vm.runInNewContext(`const STEP_META = ${JSON.stringify(Object.fromEntries(STEP_TYPES.map((t) => [t, 1])))};\nconst secretRefs = () => [];\nconst packAction = () => null;\n${wf.slice(dFrom, dTo)}\ndestinations`) as (steps: Record<string, unknown>[]) => Dest;

test("the enable review lists requests inside loops and branches, agent tools and sub-workflows", () => {
  const http = (id: string) => ({ id, type: "http", url: "https://x.example.com/" });
  const d = destinations([
    { id: "loop", type: "foreach", do: http("in-loop") },
    { id: "par", type: "parallel", branches: [http("in-branch"), { id: "deep", type: "foreach", do: { id: "deep-act", type: "action", action: "edr.isolate" } }] },
    { id: "ag", type: "agent", tools: [{ action: "intel.lookup", kind: "read" }, { action: "edr.isolate" }, { builtin: "santo.related_events" }] },
    { id: "sub", type: "run_workflow", workflow: "other" },
    { id: "odd", type: "teleport" },
  ]);
  assert.deepEqual(Array.from(d.http, (x) => x.step), ["in-loop", "in-branch"]);
  assert.deepEqual(Array.from(d.actions, (x) => `${x.step}:${x.action}:${x.agent ?? ""}`), ["deep-act:edr.isolate:", "ag:intel.lookup:read", "ag:edr.isolate:act"]);
  assert.deepEqual(Array.from(d.starts, (x) => x.step), ["sub", "odd"]);
});

test("a model call nested in a loop or a branch is still a source of untrusted output, under the id the engine taints", () => {
  const core = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8");
  const a = core.indexOf("const isAiStep"), b = core.indexOf("// What the model said");
  const aiSources = vm.runInNewContext(`${core.slice(a, b)}
aiSources`) as (d: unknown) => string[];
  const of = (d: unknown) => Array.from(aiSources(d));
  assert.deepEqual(of({ id: "a", type: "ai" }), ["a"]);
  assert.deepEqual(of({ id: "g", type: "agent" }), ["g"]);
  assert.deepEqual(of({ id: "loop", type: "foreach", do: { id: "inner", type: "ai" } }), ["loop"]);
  assert.deepEqual(of({ id: "par", type: "parallel", branches: [{ id: "x", type: "log" }, { id: "y", type: "ai" }] }), ["y"]);
  assert.deepEqual(of({ id: "l2", type: "foreach", do: { id: "i", type: "http" } }), []);
  assert.deepEqual(of(undefined), []);
});

test("a conditional approval does not end the list: if it is skipped, what follows runs on this decision", () => {
  const send = { type: "http", method: "POST", url: "https://x.example.com/block", body: "ip=1" };
  const out = after({ type: "approval", when: "steps.a.output.json.severity == 'critical'" }, send);
  assert.equal(out.length, 2);
  assert.match(out[0]!.d!, /without asking again/);
  assert.equal(out[1]!.t, "Sends POST to https://x.example.com/block");
  assert.match(out[1]!.d!, /text body: ip=1/);
  assert.equal(after({ type: "approval", message: "again?" }, send).length, 1);
});

test("a rollback that stops part-way says what ran, what failed and what never started", () => {
  const runs = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
  const a = runs.indexOf("function rollbackFailure("), b = runs.indexOf("// Reversible actions a run took:");
  const say = vm.runInNewContext(`${runs.slice(a, b)}
rollbackFailure`) as (x: unknown) => string;
  const text = say({ body: { ok: false, results: [{ undo: "edr.release", status: "done" }, { undo: "iam.unlock", status: "failed", error: "http 500" }, { undo: "fw.unblock", status: "pending" }] } });
  assert.equal(text, "Stopped. Ran: edr.release. Failed: iam.unlock (http 500). Not started: fw.unblock.");
  assert.equal(say({ body: { error: "nothing to roll back" }, message: "409" }), "nothing to roll back");
});

test("a tenant's console stays under its own path; anything else uses none", () => {
  const core = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8");
  const a = core.indexOf("const tenantBase"), b = core.indexOf("const BASE = ");
  const base = vm.runInNewContext(`${core.slice(a, b)}\ntenantBase`) as (p: string) => string;
  assert.equal(base("/t/acme/"), "/t/acme");
  assert.equal(base("/t/acme"), "/t/acme");
  assert.equal(base("/t/acme-2/index.html"), "/t/acme-2");
  for (const p of ["/", "", "/api/me", "/t/", "/t/Acme/", "/t/../x", "/x/t/acme/", "//evil.example.com/"]) assert.equal(base(p), "", p);
});

test("the field picker offers what each step returns, and marks anything holding a model call as untrusted", () => {
  const core = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8");
  const a = core.indexOf("const isAiStep"), b = core.indexOf("// What the model said");
  const fa = wf.indexOf("function stepFields("), fb = wf.indexOf("// end stepFields");
  const fields = vm.runInNewContext(`${core.slice(a, b)}\n${wf.slice(fa, fb)}\nstepFields`) as (s: unknown) => { path: string; taint?: boolean }[];
  const of = (s: unknown) => Array.from(fields(s), (f) => `${f.path}${f.taint ? " !" : ""}`);
  assert.ok(of({ id: "g", type: "agent" }).includes("steps.g.output.final.severity !"));
  assert.deepEqual(of({ id: "l", type: "foreach", do: { id: "i", type: "ai" } }), ["steps.l.output.count !", "steps.l.output.items !"]);
  assert.deepEqual(of({ id: "l", type: "foreach", do: { id: "i", type: "http" } }), ["steps.l.output.count", "steps.l.output.items"]);
  assert.deepEqual(of({ id: "a", type: "ai", expect_keys: ["severity"] }), ["steps.a.output.json.severity !", "steps.a.output.text !"]);
  assert.deepEqual(of({ id: "h", type: "http" }), ["steps.h.output.status", "steps.h.output.body"]);
  assert.deepEqual(of({ id: "x", type: "log" }), []);
});

test("a case is named as the server's preview resolves it; one the preview does not name is not shown as a title", () => {
  const forApproval = vm.runInNewContext(`const wfName = (id) => id;
const parseJ = (s) => { try { return JSON.parse(s); } catch { return null; } };
${src.slice(from, to)}
consequencesFor`) as (defs: Record<string, unknown>[], a: { kind: string; step_idx: number; preview_json?: string }) => (Line & { ai?: boolean })[];
  const defs = [{ id: "ok", type: "approval" }, { id: "known", type: "case", title: "Alert on {{ event.body.host }}", severity: "{{ vars.s }}" },
    { id: "later", type: "case", title: "AI says {{ steps.triage.output.text }}" }, { id: "plain", type: "case", title: "Fixed title", severity: "low" }];
  const out = forApproval(defs, { kind: "step", step_idx: 0, preview_json: JSON.stringify({ cases: [{ step: "known", title: "Alert on web-01", severity: "high", ai_derived: true }] }) });
  assert.equal(out[0]!.t, "Opens a case: Alert on web-01");
  assert.equal(out[0]!.d, "severity high");
  assert.equal(out[0]!.ai, true);
  assert.equal(out[1]!.t, "Opens a case; its title and severity are not worked out yet");
  assert.match(out[1]!.d!, /^the workflow says: title AI says {{/);
  assert.ok(!out[1]!.ai);
  assert.equal(out[2]!.t, "Opens a case: Fixed title");
  // no preview, or one that cannot be read: nothing is claimed
  for (const preview_json of [undefined, "{broken"]) assert.match(forApproval(defs, { kind: "step", step_idx: 0, preview_json })[0]!.t, /not worked out yet/);
});
