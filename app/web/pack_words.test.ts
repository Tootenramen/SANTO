// What an approval card says about the packs behind its actions: an untested pack is labelled in its own words, and a
// catalog that did not load is never read as "tested".   node --disable-warning=ExperimentalWarning --test web/pack_words.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "70_approvals.js"), "utf8").replace(/\r\n/g, "\n");
const body = src.slice(src.indexOf("function packWords"), src.indexOf("function approvalCard"));
const packWords = vm.runInNewContext(`${body};packWords`) as (list: unknown[], catalog: unknown[] | null) => { name: string; words: string }[];
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const list = [{ actions: ["edr.contain"] }, { actions: ["edr.lift", "chat.post"] }, { t: "Writes a log line" }];

test("one entry per untested pack, in its own words; a tested pack and a step with no action add none", () => {
  const catalog = [{ id: "edr", name: "EDR", verified: false, description: "Not tested." }, { id: "chat", name: "Chat", verified: true, description: "x" }];
  assert.deepEqual(plain(packWords(list, catalog)), [{ name: "EDR (not verified)", words: "Not tested." }]);
});

test("a catalog that did not load, or a pack that is gone, is said", () => {
  assert.deepEqual(plain(packWords(list, null)).map((p) => p.name), ["edr", "chat"]);
  assert.ok(packWords(list, null).every((p) => p.words.includes("could not be checked")));
  assert.ok(packWords(list, []).every((p) => p.words === "This pack is not loaded now."));
});
