// The Director's trust rule is "a model's benign alone must never close or suppress an alert". It was broken more than once by a
// route that looked fine on its own. This is the tripwire: every place that calls a model is listed here with what keeps its
// answer from closing anything, and a new or extra call fails until someone has decided that and written it down. The behaviour
// itself is proven by the tests each row names. It matches call text, so a model reached under another name is not seen.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const CALL = /\.complete\(|\b(?:runAgent|replayAgent|runBulk|completeStructured)\(/g;

/** `pending`: decided ahead of a file its owner has still to commit. Ignored only while the file is absent; once it exists
 *  its call count is held like any other row. */
/** `gate`: this exact text (spacing apart) must be in the file's code exactly once. */
type Row = { calls: number; guard: string; tests?: [file: string, name: string][]; pending?: true; gate?: string };
// So that halt() (a removed tenant) stops model calls: every engine step reaches a provider through this wrapper, which
// refuses first, tells a router to try no further route, and hands back the reply as it came. Changing it fails the test.
const HALT_GATE = "return { name: p.name, complete: async (req) => { this.refuseIfHalted(); try { return await p.complete({ ...req, stopped: () => this.halted }); } catch (e) { this.refuseIfHalted(); throw e; } } };";
const PLAIN: [string, string] = ["server/ai/plain_step_benign.test.ts", "plain ai step: a benign that rests on the model alone does not close a verdict-gated playbook"];
const AGENT: [string, string] = ["server/ai/cover.test.ts", "end to end: an obedient model's benign always reaches a person, whether or not the rules know the attack"];
const BULK: [string, string] = ["server/ai/bulk.test.ts", "a model's benign stands only when the rules read the event as routine; every other reading needs a person"];

const ROUTES: Record<string, Row> = {
  "server/ana/chat.ts": { calls: 1, guard: "ANA's chat: text to a signed-in person only; no tools, nothing reads the answer, it writes no verdict, case or alert", tests: [["server/ana/chat.test.ts", "the model gets names and statuses inside one fence, never event contents, and its answer comes back with who wrote it"]] },
  "server/engine/engine.ts": { calls: 5, guard: "`ai` steps (two calls) pass raiseToFloor; `agent` steps escalate through floorCheck; replay reads a recorded run and acts on nothing; the fifth is the halt wrapper the live calls go through, which does not read the reply", tests: [PLAIN, AGENT], gate: HALT_GATE },
  "server/ai/agent.ts": { calls: 1, guard: "floorCheck on the final answer: a benign the rules cannot confirm escalates", tests: [AGENT] },
  "server/ai/bulk.ts": { calls: 1, guard: "reviewReply: a benign stands only when the rules read the event as routine", tests: [BULK] },
  "evals/bulk.ts": { calls: 1, guard: "the command around runBulk; writes files and closes nothing", tests: [BULK] },
  "evals/real_gate.ts": { calls: 2, guard: "measures a local model on the cover-story and injection corpora inside a throwaway app; a report only, tools are fakes", pending: true },
  "server/ai/replay.ts": { calls: 1, guard: "re-runs a recording with a scripted provider; read-only" },
  "server/ai/author.ts": { calls: 1, guard: "drafts a workflow, returned not enabled; reads no alert verdict" },
  "server/ai/simulate.ts": { calls: 1, guard: "compares providers on stored events; a report only" },
  "server/ai/eval.ts": { calls: 2, guard: "scores a model against a labelled corpus; a report only" },
  "server/ai/labase.ts": { calls: 1, guard: "the doctor's one-word reachability check; carries no event" },
  "server/ai/router.ts": { calls: 1, guard: "transport: picks the provider; callers above judge the answer" },
  "server/ai/structured.ts": { calls: 1, guard: "transport: schema repair; the engine's `ai` step judges the answer" },
  "server/ai/wfbudget.ts": { calls: 2, guard: "transport: per-workflow budget; the caller judges the answer" },
};

function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return d.name === "node_modules" ? [] : sources(p);
    return d.name.endsWith(".ts") && !d.name.endsWith(".test.ts") ? [p] : [];
  });
}

/** Calls in code: comment lines and the functions' own declarations are not calls. */
function callsIn(src: string): number {
  return src.split("\n").filter((l) => !/^\s*(\/\/|\/?\*)/.test(l) && !/\bfunction\s+\w+\s*\(/.test(l)).reduce((n, l) => n + (l.match(CALL)?.length ?? 0), 0);
}

/** How many times the row's gate is in this source's code: whole-line comments do not count, spacing is ignored. */
function gates(gate: string, src: string): number {
  const squeeze = (t: string) => t.replace(/\s+/g, " ");
  return squeeze(src.split(/\r?\n/).filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join(" ")).split(squeeze(gate)).length - 1;
}

test("trust rule: the halt wrapper is matched as code, whole, and once", () => {
  assert.equal(gates(HALT_GATE, HALT_GATE), 1);
  const lines = (...l: string[]) => l.join(String.fromCharCode(10));
  assert.equal(gates(HALT_GATE, lines(...HALT_GATE.split(/(?<=;) /))), 1, "line breaks do not matter");
  assert.equal(gates(HALT_GATE, lines(`// ${HALT_GATE}`, "const c = await p.complete(req);")), 0, "a wrapper in a comment is not there");
  assert.equal(gates(HALT_GATE, lines(HALT_GATE, HALT_GATE)), 2);
  assert.equal(gates(HALT_GATE, HALT_GATE.replace("this.refuseIfHalted(); try", "try")), 0, "a wrapper that no longer refuses first");
  assert.equal(gates(HALT_GATE, HALT_GATE.replace("return await p.complete(", "return soften(await p.complete(").replace("}); }", "})); }")), 0, "a wrapper that touches the reply");
});

test("trust rule: every place that calls a model is listed with what stops its benign from closing an alert", () => {
  const found: Record<string, number> = {};
  for (const file of ["server", "scripts", "evals"].flatMap((d) => sources(join(ROOT, d)))) {
    const src = readFileSync(file, "utf8"), n = callsIn(src), name = relative(ROOT, file).replaceAll("\\", "/");
    if (n) found[name] = n;
    const gate = ROUTES[name]?.gate;
    if (gate) assert.equal(gates(gate, src), 1, `${name}: the halt wrapper is changed, missing or repeated`);
  }
  assert.deepEqual(found, Object.fromEntries(Object.entries(ROUTES).filter(([f, r]) => !r.pending || existsSync(join(ROOT, f))).map(([f, r]) => [f, r.calls])),
    "a model call was added, moved or removed: decide what keeps its 'benign' from closing an alert, prove it, and update ROUTES");
});

test("trust rule: the tests each route relies on still exist under those names", () => {
  for (const [route, row] of Object.entries(ROUTES))
    for (const [file, name] of row.tests ?? [])
      assert.ok(readFileSync(join(ROOT, file), "utf8").includes(`test(${JSON.stringify(name)}`), `${route} relies on ${file} :: ${name}`);
});
