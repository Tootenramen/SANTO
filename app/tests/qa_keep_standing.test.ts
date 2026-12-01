// Live pages redraw on every record, and an event from anyone who can reach a hook is a record. A redraw must not reset
// what a person is filling in before Approve, and must not keep a card whose content changed. Rotating a secret must
// send the choice the person made about the old one. Until now only the browser walk, which npm test does not run,
// looked at either. The page here is a stand-in that has only what these functions use.
//   node --disable-warning=ExperimentalWarning --test tests/qa_keep_standing.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const read = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "web", "src", f), "utf8").replace(/\r\n/g, "\n");

type Part = { name: string; dataset: { fold?: string; keep?: string; sig?: string }; open?: boolean; takeFrom?: (fresh: Part) => void; replaceWith(other: Part): void };
function page(parts: Omit<Part, "replaceWith">[]) {
  const held: Part[] = [];
  for (const p of parts) {
    const part: Part = { ...p, replaceWith: (other) => { held[held.indexOf(part)] = other; } };
    held.push(part);
  }
  return { held, querySelectorAll: (q: string) => held.filter((p) => (q === "details[data-fold]" ? p.dataset.fold !== undefined : q === "[data-keep]" && p.dataset.keep !== undefined)) };
}

test("a redraw keeps a part that shows the same, takes the new one when it changed, and keeps folds as they were", () => {
  const core = read("00_core.js");
  const source = core.slice(core.indexOf("function keepStanding("), core.indexOf("\nlet renderSeq"));
  assert.ok(source.startsWith("function keepStanding("), "the function was not found");
  const keepStanding = vm.runInNewContext(`${source};keepStanding`) as (from: unknown, next: unknown) => void;
  const told: string[] = [];
  const before = page([
    { name: "old same", dataset: { keep: "approval:1", sig: "a" }, takeFrom: (fresh) => told.push(fresh.name) },
    { name: "old changed", dataset: { keep: "approval:2", sig: "a" } },
    { name: "old gone", dataset: { keep: "approval:3", sig: "a" } },
    { name: "old opened", dataset: { fold: "why" }, open: true },
    { name: "old shut", dataset: { fold: "log" }, open: false },
  ]);
  const after = page([
    { name: "new changed", dataset: { keep: "approval:2", sig: "b" } },
    { name: "new same", dataset: { keep: "approval:1", sig: "a" } },
    { name: "new arrival", dataset: { keep: "approval:4", sig: "a" } },
    { name: "new why", dataset: { fold: "why" }, open: false },
    { name: "new log", dataset: { fold: "log" }, open: true },
    { name: "new fold", dataset: { fold: "unseen" }, open: true },
  ]);
  keepStanding(before, after);
  assert.deepEqual(after.held.map((p) => p.name), ["new changed", "old same", "new arrival", "new why", "new log", "new fold"]);
  assert.deepEqual(after.held.slice(3).map((p) => p.open), [true, false, true]);
  assert.deepEqual(told, ["new same"], "the kept part is handed the fresh one, for what may change");
});

type El = { tag: string; attrs: Record<string, unknown>; kids: El[] };
const h = (tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): El => ({ tag, attrs: attrs ?? {}, kids: kids.flat(9).filter((k) => !!k && typeof k === "object") as El[] });
const all = (e: El): El[] => [e, ...e.kids.flatMap(all)];

test("rotating sends what the person chose about the old secret, and the safe-for-the-tool choice is the one preset", async () => {
  let form: El | undefined;
  let picked = "";
  const sent: unknown[] = [];
  const rotateDialog = vm.runInNewContext(`${read("34_rotate.js")};rotateDialog`, {
    h, icon: () => null, window: { addEventListener() {} }, fmtTime: String, parseHash: () => ({}),
    modal: (_title: string, body: El) => { form = body; return () => {}; },
    FormData: class { get(name: string) { return name === "old-secret" ? picked : null; } },
    api: async (...call: unknown[]) => { sent.push(call); throw new Error("stop here"); },
    Number,
  }) as (hook: { id: string; auth: string }) => void;
  rotateDialog({ id: "hk_1", auth: "bearer" });
  const radios = all(form!).filter((e) => e.attrs.type === "radio");
  assert.deepEqual(radios.map((r) => [r.attrs.value, r.attrs.checked]), [["86400", true], ["0", false]]);
  const submit = form!.attrs.onsubmit as (e: unknown) => Promise<void>;
  for (const r of radios) {
    picked = String(r.attrs.value);
    await submit({ preventDefault() {}, submitter: null });
  }
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [["POST", "/api/hooks/hk_1/rotate", { grace_s: 86400 }], ["POST", "/api/hooks/hk_1/rotate", { grace_s: 0 }]]);
});

test("after a rotation the page says whether the old secret still works", () => {
  const oldSecretLine = vm.runInNewContext(`${read("34_rotate.js")};oldSecretLine`, { window: { addEventListener() {} }, fmtTime: (t: number) => `time ${t}` }) as (until: number | null) => string;
  assert.match(oldSecretLine(5), /^The old secret keeps working until time 5\./);
  assert.equal(oldSecretLine(null), "The old secret is refused from now on.");
});
