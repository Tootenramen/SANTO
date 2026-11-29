import test from "node:test";
import assert from "node:assert/strict";
import { secretScopes } from "./secret_scopes.ts";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const BOOT = "boot-token-000000000000";

test("the admin route sets, replaces and clears a secret's limit, which the vault then enforces", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  const s = await startAdmin(app, BOOT);
  const call = async (path: string, body: unknown, token = BOOT) => {
    const r = await fetch(`${s.url}${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const limit = () => app.secrets.vault.list().find((r) => r.name === "SLACK_TOKEN")!.scopes ?? null;
  try {
    app.secrets.set("SLACK_TOKEN", "xoxb-1");
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "a", type: "log", message: "x" }] }).errors, []);
    const route = "/api/secrets/SLACK_TOKEN/scopes";
    assert.deepEqual((await call(route, { workflows: ["w"], packs: ["slack"] })).json, { ok: true, name: "SLACK_TOKEN", scopes: { workflows: ["w"], packs: ["slack"] } });
    assert.deepEqual(limit(), { workflows: ["w"], packs: ["slack"] });
    for (const [body, why] of [[{ workflows: ["w", "typo"] }, /no such workflow or source: typo/], [{}, /at least one/], [{ workflows: [] }, /at least one/], [{ workflow: ["w"] }, /send \{/],
      [{ workflows: "w" }, /send \{/], [{ clear: false }, /send \{/], [{ clear: true, packs: ["slack"] }, /send \{/]] as const) {
      const r = await call(route, body);
      assert.equal(r.status, 422, JSON.stringify(body));
      assert.match(String(r.json.detail), why, JSON.stringify(body));
    }
    assert.deepEqual(limit(), { workflows: ["w"], packs: ["slack"] }, "a refused request changes nothing");
    assert.equal((await call("/api/secrets/NOPE/scopes", { clear: true })).status, 404);
    // Only an admin: an analyst who could widen a limit could point their own workflow at any secret.
    assert.equal((await call("/api/users", { name: "root", role: "admin", password: "correct horse battery" })).status, 201);
    const login = async (name: string) => String((await call("/api/login", { name, password: "correct horse battery" })).json.token);
    const admin = await login("root");
    assert.equal((await call("/api/users", { name: "ann", role: "analyst", password: "correct horse battery" }, admin)).status, 201);
    const analyst = await login("ann");
    assert.equal((await call(route, { clear: true }, analyst)).status, 403);
    assert.deepEqual(limit(), { workflows: ["w"], packs: ["slack"] });
    // Reading the limits: names and scopes only, and admins only.
    const read = async (token: string) => { const r = await fetch(`${s.url}/api/secrets/limits`, { headers: { authorization: `Bearer ${token}` } }); return { status: r.status, text: await r.text() }; };
    app.secrets.set("OPEN_ONE", "value-never-returned");
    const seen = await read(admin);
    assert.deepEqual([seen.status, JSON.parse(seen.text)], [200, [{ name: "OPEN_ONE", scopes: null }, { name: "SLACK_TOKEN", scopes: { workflows: ["w"], packs: ["slack"] } }]]);
    assert.ok(!seen.text.includes("value-never-returned") && !seen.text.includes("xoxb-1"));
    for (const [who, token] of [["analyst", analyst], ["nobody", "wrong-token"]] as const) {
      const r = await read(token);
      assert.ok((r.status === 403 || r.status === 401) && !r.text.includes("SLACK_TOKEN"), `${who}: ${r.status} ${r.text}`);
    }
    assert.equal((await call(route, { clear: true }, admin)).status, 200);
    assert.equal(limit(), null);
    assert.deepEqual(app.db.prepare("SELECT actor FROM audit WHERE action='secret.scoped' ORDER BY seq").all().map((r) => r.actor).at(-1), "user:root");
    assert.equal(app.audit.verify().ok, true);
  } finally { await s.close(); app.db.close(); }
});

test("a poll source is named as source:<id>, and only an existing one", () => {
  const app = makeApp({ dbPath: ":memory:" });
  const made = app.sources.create({ name: "s", url: "https://siem.example.test/a", interval_s: 60, egress_allow: ["siem.example.test"] });
  const id = (app.db.prepare("SELECT id FROM sources").get() as { id: string }).id;
  assert.deepEqual(made.errors ?? [], []);
  assert.deepEqual(secretScopes(app.db, { workflows: [`source:${id}`] }), { scopes: { workflows: [`source:${id}`] } });
  assert.ok("error" in secretScopes(app.db, { workflows: ["source:nope"] }));
  assert.ok("error" in secretScopes(app.db, { workflows: [id] }));
  app.db.close();
});
