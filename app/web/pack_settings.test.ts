// Pack settings: an address the allowed hosts would block is said before saving.
//   node --disable-warning=ExperimentalWarning --test web/pack_settings.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "80_more.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const hostList"), to = src.indexOf("async function packSettings");
const { hostList, packSettingsProblem, packSettingsStart } = vm.runInNewContext(`${src.slice(from, to)}\n({ hostList, packSettingsProblem, packSettingsStart })`, { URL }) as {
  packSettingsStart: (k: Record<string, unknown>, s: Record<string, unknown>, d?: Record<string, unknown>) => { props: Record<string, { default?: unknown }>; note: string };
  hostList: (t: string) => string[]; packSettingsProblem: (c: Record<string, unknown>, h: string[]) => string;
};

test("hosts are read from commas and spaces, lower-cased", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(hostList(" Hive.Example.net,  10.example:9000\n"))), ["hive.example.net", "10.example:9000"]);
});

test("an address must be among the allowed hosts, with or without its port; other settings are left alone", () => {
  assert.equal(packSettingsProblem({ base_url: "https://hive.example.net/api", region: "eu-west-1" }, ["hive.example.net"]), "");
  assert.equal(packSettingsProblem({ base_url: "https://hive.example.net:9000" }, ["hive.example.net:9000"]), "");
  assert.match(packSettingsProblem({ base_url: "https://other.example.org" }, ["hive.example.net"]), /other\.example\.org, which is not in the allowed hosts/);
  // a look-alike is not the same host
  assert.notEqual(packSettingsProblem({ base_url: "https://hive.example.net.evil.test" }, ["hive.example.net"]), "");
  assert.notEqual(packSettingsProblem({ base_url: "https://hive.example.net@evil.test" }, ["hive.example.net"]), "");
  assert.match(packSettingsProblem({}, []), /at least one host/);
});

const schema = { type: "object", properties: { base_url: { type: "string" }, verify: { type: "boolean", default: true }, org: { type: "string" } } };
const shipped = { base_url: "https://thehive.example.com" };
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test("a pack not yet configured starts from its shipped defaults", () => {
  const s = packSettingsStart({ configured: false }, schema, shipped);
  assert.deepEqual(plain(s.props), { base_url: { type: "string", default: shipped.base_url }, verify: { type: "boolean", default: true }, org: { type: "string" } });
  assert.equal(s.note, "");
});

test("a configured pack shows what is saved and nothing else: no default passes for a saved value", () => {
  const s = packSettingsStart({ configured: true, config: { base_url: "https://hive.corp.example.net", verify: false } }, schema, shipped);
  assert.deepEqual(plain(s.props), { base_url: { type: "string", default: "https://hive.corp.example.net" }, verify: { type: "boolean", default: false }, org: { type: "string" } });
  assert.equal(s.note, "");
});

test("a saved value with no field is named before saving removes it; unsent values are said", () => {
  assert.match(packSettingsStart({ configured: true, config: { legacy: "x" } }, schema, shipped).note, /will be removed if you save: legacy\./);
  const unsent = packSettingsStart({ configured: true }, schema, shipped);
  assert.match(unsent.note, /no saved values were sent/);
  assert.deepEqual(plain(unsent.props), { base_url: { type: "string" }, verify: { type: "boolean" }, org: { type: "string" } });
});
