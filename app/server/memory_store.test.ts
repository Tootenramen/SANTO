import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { MAX_FACTS, addFact, listFacts, removeFact } from "./memory_store.ts";
import { watchBriefing } from "./briefing.ts";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const BOOT = "boot-token-000000000000";
const ATTACK = { title: "Alert", command_line: "vssadmin delete shadows /all /quiet" };
const put = (app: ReturnType<typeof makeApp>, hookId: string, body: unknown) =>
  app.ingress.ingest(app.ingress.hook(hookId)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" }).event_id!;

test("a fact is stored as the signed-in person's, re-confirmed in place, removed, and each change is in the audit chain", () => {
  const app = makeApp({ dbPath: ":memory:" });
  const now = Date.now();
  const spoof = addFact(app.db, app.audit, { subject: "host", value: "dc01", role: "domain-controller", confirmed_by: "mallory" }, { user: "rae" }, now);
  assert.ok("error" in spoof && listFacts(app.db).length === 0);
  const a = addFact(app.db, app.audit, { subject: "host", value: "DC01", role: "domain-controller" }, { user: "rae" }, now);
  const b = addFact(app.db, app.audit, { subject: "host", value: "dc01", role: "domain-controller", days: 30 }, { user: "sam" }, now + 1);
  assert.ok("fact" in a && "fact" in b && a.fact.id === b.fact.id);
  assert.deepEqual(listFacts(app.db).map((f) => [f.value, f.confirmed_by]), [["dc01", "sam"]]);
  assert.equal(removeFact(app.db, app.audit, "fct_nothing", { user: "rae" }), false);
  assert.equal(removeFact(app.db, app.audit, a.fact.id, { user: "rae" }), true);
  assert.deepEqual(app.db.prepare("SELECT actor, action FROM audit WHERE action LIKE 'memory.%' ORDER BY seq").all().map((r) => `${r.actor} ${r.action}`),
    ["rae memory.added", "sam memory.reconfirmed", "rae memory.removed"]);
  assert.equal(app.audit.verify().ok, true);
  for (let i = 0; i < MAX_FACTS; i++) assert.ok("fact" in addFact(app.db, app.audit, { subject: "host", value: `h${i}`, role: "test-machine" }, { user: "rae" }, now));
  assert.ok("error" in addFact(app.db, app.audit, { subject: "host", value: "one-more", role: "test-machine" }, { user: "rae" }, now));
  assert.ok("fact" in addFact(app.db, app.audit, { subject: "host", value: "h0", role: "test-machine" }, { user: "sam" }, now), "a full table still re-confirms");
  app.db.close();
});

test("an opened event carries the notes beside its reading, which no fact changes", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  const s = await startAdmin(app, BOOT);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const id = put(app, hook.id, { ...ATTACK, host: "scan01" });
    const get = async () => (await (await fetch(`${s.url}/api/events/${id}`, { headers: { authorization: `Bearer ${BOOT}` } })).json()) as { answer: unknown; memory: { value: string; text: string }[] };
    const before = await get();
    assert.deepEqual(before.memory, []);
    // The most tempting fact: the host that ran the command is "only" a scanner.
    addFact(app.db, app.audit, { subject: "host", value: "scan01", role: "vulnerability-scanner" }, { user: "rae" }, Date.now() - 1);
    const after = await get();
    assert.deepEqual(after.answer, before.answer);
    assert.deepEqual(after.memory.map((n) => n.value), ["scan01"]);
    assert.match(after.memory[0]!.text, /rae confirmed on .* This does not change the reading/);
  } finally { await s.close(); app.db.close(); }
});

test("the briefing: an important fact raises its own row, and nothing else about the briefing changes", () => {
  const app = makeApp({ dbPath: ":memory:" });
  const hook = app.createHook({ name: "h", auth: "none" });
  const dc = put(app, hook.id, { ...ATTACK, host: "dc01" });
  put(app, hook.id, { ...ATTACK, host: "laptop-7" });
  const scopeOf = (id: string) => app.ingress.scopeOf(id);
  const brief = (o: { newBytes?: number } = {}) => watchBriefing(app.db, scopeOf, { now: Date.now(), ...o });
  const before = brief();
  assert.equal(before.needs_you_total, 1, "the two look alike until a fact tells them apart");
  addFact(app.db, app.audit, { subject: "host", value: "laptop-7", role: "test-machine" }, { user: "rae" }, Date.now() - 1);
  assert.deepEqual(brief().needs_you, before.needs_you, "a role that is not important changes nothing");
  addFact(app.db, app.audit, { subject: "host", value: "dc01", role: "domain-controller" }, { user: "rae" }, Date.now() - 1);
  const after = brief();
  assert.deepEqual([after.by_verdict, after.needs_you_events, after.needs_you_total], [before.by_verdict, before.needs_you_events, 2]);
  assert.deepEqual(after.needs_you.map((r) => [r.verdict, r.severity]), [[before.needs_you[0]!.verdict, before.needs_you[0]!.severity], [before.needs_you[0]!.verdict, before.needs_you[0]!.severity]]);
  assert.equal(after.do_first[0]!.event_id, dc);
  assert.ok(after.do_first[0]!.parts.some((p) => p.reason === "it involves a domain controller you confirmed"), JSON.stringify(after.do_first[0]!.parts));
  assert.equal(after.memory_not_checked, 0);
  // A new fact starts the comparison again under the same byte budget, and what is left over is counted.
  addFact(app.db, app.audit, { subject: "account", value: "root", role: "admin-account" }, { user: "rae" }, Date.now() - 1);
  assert.equal(brief({ newBytes: 1 }).memory_not_checked, 1);
  assert.equal(brief({ newBytes: 1 }).memory_not_checked, 0);
  for (const f of listFacts(app.db)) removeFact(app.db, app.audit, f.id, { user: "rae" });
  assert.deepEqual(brief().needs_you, before.needs_you);
  app.db.close();
});

test("only the read side imports the store: nothing that runs a workflow, an agent, a pack or a model can write a fact", () => {
  const SERVER = import.meta.dirname;
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [join(dir, e.name)] : []);
  const using = sources(SERVER).filter((f) => /["'][^"']*memory_store\.ts["']/.test(readFileSync(f, "utf8"))).map((f) => relative(SERVER, f).split(sep).join("/"));
  assert.deepEqual(using.sort(), ["briefing.ts", "http/admin.ts"]);
  assert.doesNotMatch(readFileSync(join(SERVER, "briefing.ts"), "utf8"), /\b(addFact|removeFact|memory_facts)\b/, "the briefing only reads");
});

test("the routes: admins only, and a fact is written or removed only by a signed-in person, under their own name", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  const s = await startAdmin(app, BOOT);
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${s.url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  const fact = { subject: "host", value: "dc01", role: "domain-controller" };
  const refused = async (label: string, token: string) => {
    const post = await call(token, "POST", "/api/memory", fact);
    const del = await call(token, "DELETE", "/api/memory/fct_0123456789abcdef");
    assert.deepEqual([post.status, del.status], [403, 403], label);
  };
  try {
    await refused("api.token before any user exists", BOOT);
    const password = "correct horse battery";
    const login = async (name: string) => String((await call(BOOT, "POST", "/api/login", { name, password })).json.token);
    assert.equal((await call(BOOT, "POST", "/api/users", { name: "root", role: "admin", password })).status, 201);
    const admin = await login("root");
    const minted = await call(admin, "POST", "/api/tokens", { name: "automation", scopes: ["read", "users.manage"] });
    assert.equal(minted.status, 201);
    await refused("an admin's API token", String(minted.json.token));
    for (const role of ["viewer", "analyst", "approver"]) {
      assert.equal((await call(admin, "POST", "/api/users", { name: `u-${role}`, role, password })).status, 201);
      const t = await login(`u-${role}`);
      await refused(role, t);
      const list = await call(t, "GET", "/api/memory");
      assert.deepEqual([list.status, list.json.need], [403, "users.manage"], role);
      if (role !== "viewer") {
        assert.ok((await call(t, "POST", "/api/break-glass", { reason: "paged at 3am, containing an incident now" })).status < 300, role);
        await refused(`${role} in a break-glass elevation`, t);
        assert.equal((await call(t, "GET", "/api/memory")).status, 403);
      }
    }
    assert.equal(listFacts(app.db).length, 0, "a refused request stores nothing");
    const spoof = await call(admin, "POST", "/api/memory", { ...fact, confirmed_by: "u-viewer" });
    assert.deepEqual([spoof.status, listFacts(app.db).length], [422, 0]);
    const made = await call(admin, "POST", "/api/memory", fact);
    assert.deepEqual([made.status, made.json.fact.confirmed_by, made.json.fact.value], [201, "root", "dc01"]);
    const list = await call(admin, "GET", "/api/memory");
    assert.deepEqual([list.json.facts.length, list.json.roles["domain-controller"].label], [1, "a domain controller"]);
    assert.equal((await call(admin, "DELETE", `/api/memory/${made.json.fact.id}`)).status, 200);
    assert.equal((await call(admin, "DELETE", `/api/memory/${made.json.fact.id}`)).status, 404);
    assert.deepEqual(app.db.prepare("SELECT actor, action FROM audit WHERE action LIKE 'memory.%' ORDER BY seq").all().map((r) => `${r.actor} ${r.action}`), ["root memory.added", "root memory.removed"]);
    assert.equal(app.audit.verify().ok, true);
  } finally { await s.close(); app.db.close(); }
});
