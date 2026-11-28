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

test("a pack that is not installed is one thing; a problem the console does not know is kept", () => {
  const o = count({ packs: [{ id: "x", loaded: false, secrets_missing: [] }], secrets: [], problems: ['pack "x" is not installed', "something new from the server"] });
  assert.deepEqual([o.packs.length, o.problems], [1, ["something new from the server"]]);
});
