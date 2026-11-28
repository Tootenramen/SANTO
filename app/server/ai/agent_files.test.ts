// FR33 Bible F17: agents are files. Every shipped agent must load against the REAL pack library, obey the autonomy rules, and
// become a workflow step that the engine's own validator accepts.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadAgents, validateAgentFile, agentStep, DEFAULT_AGENTS_DIR } from "./agent_files.ts";
import { PackRegistry } from "../packs/packs.ts";
import { DEFAULT_PACKS_DIR } from "../app.ts";
import { validateWorkflow } from "../engine/engine.ts";
import { tmp } from "../../tests/helpers.ts";

const packs = new PackRegistry(DEFAULT_PACKS_DIR);

test("the shipped agents all load against the real pack library", () => {
  const r = loadAgents(DEFAULT_AGENTS_DIR, packs);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.agents.map((a) => a.id), ["enrich", "hunter", "responder", "triage"]);
  for (const a of r.agents.filter((x) => x.autonomy === "suggest")) assert.ok(a.tools.every((t) => t.builtin || t.kind === "read"), `${a.id} is read-only`);
  assert.equal(r.agents.find((a) => a.id === "responder")!.autonomy, "ask");
});

test("each agent becomes a workflow step the engine accepts; a suggest agent followed by an action is refused", () => {
  const { agents } = loadAgents(DEFAULT_AGENTS_DIR, packs);
  for (const a of agents) {
    const wf = { id: `w-${a.id}`, name: a.name, trigger: { hook: "hk" }, steps: [agentStep(a), { id: "done", type: "log", message: "ok" }] };
    assert.deepEqual(validateWorkflow(wf, packs), [], a.id);
  }
  const triage = agents.find((a) => a.id === "triage")!;
  const bad = { id: "w", name: "w", trigger: { hook: "hk" }, steps: [agentStep(triage), { id: "ap", type: "approval", message: "go?" }, { id: "go", type: "http", method: "POST", url: "https://x.example/h" }] };
  assert.ok(validateWorkflow(bad, packs).some((e) => /autonomy suggest means nothing after it may act/.test(e)));
});

test("a bad agent file is reported by name and never loaded", () => {
  const d = join(tmp(), "agents"); mkdirSync(d);
  const ok = { id: "ok", name: "Ok", purpose: "p", goal: "g", autonomy: "suggest", tools: [{ builtin: "santo.related_events" }] };
  writeFileSync(join(d, "ok.json"), JSON.stringify(ok));
  writeFileSync(join(d, "auto.json"), JSON.stringify({ ...ok, id: "auto", autonomy: "auto" }));
  writeFileSync(join(d, "wrongid.json"), JSON.stringify({ ...ok, id: "other" }));
  writeFileSync(join(d, "ghost.json"), JSON.stringify({ ...ok, id: "ghost", tools: [{ action: "nope.nothing", kind: "read" }] }));
  writeFileSync(join(d, "junk.json"), "{ not json");
  const r = loadAgents(d, packs);
  assert.deepEqual(r.agents.map((a) => a.id), ["ok"]);
  assert.deepEqual(r.errors.map((e) => e.file).sort(), ["auto.json", "ghost.json", "junk.json", "wrongid.json"]);
  assert.match(r.errors.find((e) => e.file === "auto.json")!.errors.join(), /not available yet/);
  assert.match(r.errors.find((e) => e.file === "ghost.json")!.errors.join(), /no loaded pack provides/);
  assert.deepEqual(validateAgentFile(null), ["must be a JSON object"]);
});
