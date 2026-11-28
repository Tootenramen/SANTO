// A missing key is one thing to set up. The server says it up to three ways (pack line, secret line, problem sentence).
//   node --disable-warning=ExperimentalWarning --test web/readiness_list.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "82_gallery.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function extraProblems"), to = src.indexOf("function readinessList");
const openItems = vm.runInNewContext(`${src.slice(from, to)}\nopenItems`, {}) as (r: unknown) => { packs: unknown[]; secrets: { name: string }[]; problems: string[] };
const count = (r: unknown) => JSON.parse(JSON.stringify(openItems(r))) as ReturnType<typeof openItems>;

test("a pack's missing secret is listed once, not again as a secret or a problem", () => {
  const o = count({ packs: [{ id: "twilio", loaded: true, secrets_missing: ["T"] }], secrets: [{ name: "T", set: false }, { name: "URL", set: false }],
    problems: ['pack "twilio" needs secret T', "secret T is not set", "secret URL is not set"] });
  assert.deepEqual([o.packs.length, o.secrets.map((s) => s.name), o.problems], [1, ["URL"], []]);
});

type Node = { cls: string; kids: unknown[] };
const h = (_: string, a: { class?: string } | null, ...kids: unknown[]): Node => ({ cls: a?.class ?? "", kids: kids.flat(Infinity).filter(Boolean) });
const draw = vm.runInNewContext(`${src.slice(src.indexOf("function extraProblems"), src.indexOf("const readyBadge"))}\nreadinessList`, { h, icon: () => null }) as (r: unknown) => Node;
const text = (n: unknown): string => (typeof n === "string" ? n : ((n as Node)?.kids ?? []).map(text).join(" "));
const clear = { ready: true, packs: [], secrets: [], problems: [] };

test("a warning is shown even when nothing blocks, and nothing is added without one", () => {
  const warned = draw({ ...clear, warnings: ["event.body.hots is not a field this source has sent"] });
  assert.ok(text(warned).includes("Nothing to configure"), text(warned));
  assert.ok(text(warned).includes("would come out blank. It can still be turned on. event.body.hots"), text(warned));
  assert.equal(draw(clear).cls, "okline");
  const blocked = draw({ ...clear, ready: false, secrets: [{ name: "URL", set: false }], warnings: ["steps.x is read before any step with that id has run"] });
  assert.ok(text(blocked).includes("Set secret URL") && text(blocked).includes("steps.x is read before"), text(blocked));
});

test("a pack that is not installed is one thing; a problem the console does not know is kept", () => {
  const o = count({ packs: [{ id: "x", loaded: false, secrets_missing: [] }], secrets: [], problems: ['pack "x" is not installed', "something new from the server"] });
  assert.deepEqual([o.packs.length, o.problems], [1, ["something new from the server"]]);
});
