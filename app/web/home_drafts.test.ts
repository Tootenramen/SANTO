// Home's rows for what SANTO drafted: ready is counted from the server's readiness, a hook that could not be asked is
// reported as unchecked (never as "nothing drafted"), and every row says it is off.
//   node --disable-warning=ExperimentalWarning --test web/home_drafts.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "20_home.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function draftRows"), to = src.indexOf("const HOME_DRAFT_ROWS");
type Rows = { rows: { id: string; title: string; detail: string; ready: number }[]; failed: number };
const draftRows = vm.runInNewContext(`${src.slice(from, to)}\ndraftRows`, { plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}` }) as (list: unknown[]) => Rows;
const draft = (ready: boolean) => ({ readiness: { ready } });
const answer = (id: string, drafts: unknown[], not_shown = 0) => ({ hook: { id, name: id.toUpperCase() }, r: { drafts, not_shown } });
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

test("a row counts what is ready and what needs setup, and says it is off", () => {
  const [row] = plain(draftRows([answer("edr", [draft(true), draft(false), draft(false)], 2)]).rows);
  assert.equal(row!.title, "EDR: 3 automations drafted");
  assert.equal(row!.detail, "1 ready to read and turn on · 2 need setup first · 2 more not listed · off until a person turns one on");
  assert.equal(plain(draftRows([answer("a", [draft(false)])]).rows)[0]!.detail, "1 needs setup first · off until a person turns one on");
});

test("hooks with something ready come first; a hook with nothing drafted has no row", () => {
  const r = plain(draftRows([answer("later", [draft(false)]), answer("empty", []), answer("now", [draft(true)])]));
  assert.deepEqual(r.rows.map((x) => x.id), ["now", "later"]);
  assert.equal(r.failed, 0);
});

test("a hook that could not be asked is counted as failed, not as empty", () => {
  const r = plain(draftRows([{ hook: { id: "x", name: "X" }, r: null }, answer("empty", [])]));
  assert.deepEqual([r.rows.length, r.failed], [0, 1]);
});
