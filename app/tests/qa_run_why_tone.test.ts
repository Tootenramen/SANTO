// A run can end "succeeded" with a call its reply did not confirm. The "Why" box on the run page must not be green then.
// Until now only the browser walk, which npm test does not run, looked. The page here is a stand-in: the real runDetail
// with the helpers it calls replaced, and elements kept as plain objects.
//   node --disable-warning=ExperimentalWarning --test tests/qa_run_why_tone.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "web", "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const part = (from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

type El = { attrs: Record<string, unknown> | null; kids: unknown[]; dataset: Record<string, string> };
const find = (n: unknown, id: string): El | undefined => {
  if (Array.isArray(n)) { for (const x of n) { const f = find(x, id); if (f) return f; } return undefined; }
  const el = n as El | null;
  if (!el || !Array.isArray(el.kids)) return undefined;
  return el.attrs?.["data-testid"] === id ? el : find(el.kids, id);
};

async function whyBox(input: unknown, flagged = false) {
  const status = "succeeded";
  const run = { id: "run_1", workflow_id: "w", workflow_version: 1, event_id: "e", status: "succeeded", unconfirmed: flagged, cursor: 1, created_at: 1, not_undone: [],
    steps: [{ idx: 0, step_id: "act", type: "action", status, input_json: JSON.stringify(input), output_json: null, error: null, started_at: null }] };
  const nothing = () => null;
  const stubs: Record<string, unknown> = {
    h: (_tag: string, attrs: El["attrs"], ...kids: unknown[]): El => ({ attrs, kids, dataset: {} }),
    api: async (_m: string, path: string) => (path === "/api/runs/run_1" ? run : path.endsWith("/compensations") ? [] : null),
    S: { workflows: [] }, STEP_META: {}, CUT_OFF_WHY: "",
    aiSources: () => [], isAiStep: () => false, plural: () => "", dur: () => "", fmtTime: () => "", wfName: () => "", pretty: () => "",
    pageHead: nothing, statusBadge: nothing, setFlag: nothing, openEvent: nothing, icon: nothing, downloadAuthed: nothing, notLoaded: nothing,
    requeueControl: nothing, compensationsCard: nothing, stepWhy: nothing, explainFailure: () => "", wasCutOff: () => false,
    floorNote: nothing, investigationCard: nothing, aiReply: nothing, can: () => false,
  };
  const marks = part("function unconfirmedActions", "// What the server knows this run changed");
  // that one line only: what follows it in the file is not what this test is about, and it changes
  const parseJ = /^const parseJ = .*$/m.exec(src)![0];
  const page = vm.runInNewContext(`${parseJ}\n${marks}\n${part("async function runDetail", "// FR33 F4:")};runDetail`, stubs) as (id: string) => Promise<unknown>;
  const box = find(await page("run_1"), "run-why");
  assert.ok(box, "the page has a Why box");
  return box.attrs!.class;
}

test("the Why box is not green when a reply did not confirm a call", async () => {
  assert.equal(await whyBox({ action: "edr.isolate", pack_sha256: "ab", confirmed: false }), "warnline");
  assert.equal(await whyBox({ items: 2, requests: [{ action: "edr.isolate", pack_sha256: "ab", confirmed: false }] }), "warnline");
  assert.equal(await whyBox({ action: "edr.isolate", pack_sha256: "ab" }), "okline");
  // the server marks the run itself: no step lists the call (a record can lose its list), and the box is still not green
  assert.equal(await whyBox({ action: "edr.isolate", pack_sha256: "ab" }, true), "warnline");
});
