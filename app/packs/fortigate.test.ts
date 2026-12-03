// FortiGate pack against the fake in fakes/fortigate.ts. Built from public docs. Not tested against Fortinet.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { fortigateFake } from "./fakes/fortigate.ts";
import type { FakeOptions } from "./fakes/fortigate.ts";
import { validatePack } from "../server/packs/packs.ts";
import type { Pack } from "../server/packs/packs.ts";

const LABEL = "Built from public docs. Not tested against Fortinet.";
const DIR = import.meta.dirname;
const pack = JSON.parse(readFileSync(join(DIR, "fortigate.json"), "utf8")) as Pack & { description: string; verified: boolean };
const TOKEN = "fake-token-value-0123456789";
const IP = "203.0.113.7";
const OBJ = `santo-block-${IP}`;
const CHANGES = ["create_address", "delete_address", "add_group_member", "remove_group_member"];

test("the pack loads, carries the label, stays unverified, never calls itself supported, and every change waits for approval", () => {
  assert.deepEqual(validatePack(pack), []);
  assert.ok(pack.description.startsWith(LABEL));
  assert.equal(pack.verified, false);
  assert.doesNotMatch(JSON.stringify(pack), /\bsupported\b/i);
  for (const [name, a] of Object.entries(pack.actions)) {
    assert.equal(a.requires_approval === true, CHANGES.includes(name), name);
    assert.ok(a.description?.includes(LABEL), `${name}: label`);
  }
  assert.deepEqual(Object.entries(pack.actions).filter(([, a]) => a.undo).map(([n, a]) => `${n}>${a.undo!.action}`), ["create_address>delete_address", "add_group_member>remove_group_member"]);
});

test("every operation the pack performs has a row with a public source URL", () => {
  const doc = readFileSync(join(DIR, "FORTIGATE_SOURCES.md"), "utf8");
  assert.ok(doc.includes(LABEL) && doc.includes("UNVERIFIED"));
  for (const op of ["auth", ...Object.keys(pack.actions)]) {
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${op}\``));
    assert.ok(row, `${op}: a row`);
    assert.match(row!, /https:\/\//, `${op}: a source URL`);
  }
});

type Step = { action: string; input: unknown };
async function run(steps: Step[], options: Partial<FakeOptions> = {}, token = TOKEN, keep = false) {
  const fake = fortigateFake({ token: TOKEN, groups: ["santo-blocklist"], ...options });
  const srv = await listen(fake.handler);
  const app = makeApp({ packsDir: DIR });
  app.secrets.set("FORTIGATE_API_TOKEN", token);
  assert.deepEqual(app.configurePack("fortigate", { config: { base_url: srv.url, vdom: "root" }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
  const hook = app.createHook({ name: "fg", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: steps.flatMap((s, i) => [
    ...(CHANGES.includes(s.action) ? [{ id: `ask${i}`, type: "approval", message: "go?" }] : []), { id: `s${i}`, type: "action", action: `fortigate.${s.action}`, input: s.input },
  ]) }).errors, []);
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  assert.equal(fake.calls.length, 0, "nothing is sent before the first approval");
  for (let n = 0; n < steps.length; n++) {
    const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(id) as { id: string } | undefined;
    if (!apr) break;
    app.engine.decide(apr.id, "approved", "dana");
    await app.engine.idle();
  }
  const state = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(id) as { status: string; error: string | null };
  const recorded = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()) + String(state.error);
  assert.ok(!recorded.includes(token), "the token is never recorded");
  if (!keep) await srv.close();
  return { app, id, state, fake, close: () => srv.close() };
}

const BLOCK: Step[] = [{ action: "create_address", input: { ip: IP } }, { action: "add_group_member", input: { group: "santo-blocklist", name: OBJ } }];

test("create the object, add it to the group, read the group back", async () => {
  const r = await run([...BLOCK, { action: "get_group", input: { group: "santo-blocklist" } }]);
  assert.equal(r.state.status, "succeeded", String(r.state.error));
  assert.deepEqual([r.fake.addresses(), r.fake.members("santo-blocklist")], [[OBJ], [OBJ]]);
  assert.deepEqual(r.fake.calls.map((c) => `${c.method} ${c.path}`), [
    "POST /api/v2/cmdb/firewall/address?vdom=root",
    "POST /api/v2/cmdb/firewall/addrgrp/santo-blocklist/member?vdom=root",
    "GET /api/v2/cmdb/firewall/addrgrp/santo-blocklist?vdom=root",
  ]);
  assert.deepEqual(r.fake.calls[0]!.body, { name: OBJ, type: "ipmask", subnet: `${IP} 255.255.255.255`, comment: "Created by SANTO" });
});

test("rollback of the whole block removes the member first and then the object", async () => {
  const r = await run(BLOCK, {}, TOKEN, true);
  assert.equal(r.state.status, "succeeded", String(r.state.error));
  const back = await r.app.engine.rollbackRun(r.id, "erin", "false positive");
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.deepEqual([r.fake.addresses(), r.fake.members("santo-blocklist")], [[], []]);
  assert.deepEqual(r.fake.calls.slice(2).map((c) => `${c.method} ${c.path}`), [
    `DELETE /api/v2/cmdb/firewall/addrgrp/santo-blocklist/member/${OBJ}?vdom=root`,
    `DELETE /api/v2/cmdb/firewall/address/${OBJ}?vdom=root`,
  ]);
  await r.close();
});

test("a name with a slash stays one path piece", async () => {
  const r = await run([{ action: "remove_group_member", input: { group: "santo-blocklist", name: "10.0.0.0/8" } }]);
  assert.equal(r.state.status, "failed"); // the fake has no such member: 404
  assert.equal(r.fake.calls[0]!.path, "/api/v2/cmdb/firewall/addrgrp/santo-blocklist/member/10.0.0.0%2F8?vdom=root");
});

for (const status of [400, 403, 404, 424, 500] as const) {
  test(`a ${status} from the create call fails the run and the group is never touched`, async () => {
    const r = await run(BLOCK, { failWith: status });
    assert.equal(r.state.status, "failed");
    assert.match(r.state.error ?? "", new RegExp(String(status)));
    assert.equal(r.fake.calls.length, 1);
  });
}

test("a second create of the same address is refused by the device and the run fails", async () => {
  const r = await run([BLOCK[0]!, BLOCK[0]!]);
  assert.equal(r.state.status, "failed");
  assert.deepEqual(r.fake.addresses(), [OBJ]);
});

test("a wrong token changes nothing", async () => {
  const r = await run(BLOCK, {}, "wrong-token-value-0123456789");
  assert.equal(r.state.status, "failed");
  assert.match(r.state.error ?? "", /401/);
  assert.deepEqual(r.fake.addresses(), []);
});
