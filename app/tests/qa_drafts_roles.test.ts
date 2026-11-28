// QA, priority 3: turning drafted automations on is a signed-in person's act. core's test refuses the bootstrap token;
// this one asks everybody else who is not that person: other roles, and API tokens, an admin's own included. Each sends a
// CORRECT draft hash, so a refusal here comes from who is asking and from nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeApp, startAdmin, post } from "./helpers.ts";

const BOOT = "bootstrap-token-for-this-test";
const PASSWORD = "correct horse battery staple";

test("draft approval: only a signed-in person with the right gets as far as the draft; API tokens and lesser roles are refused", async () => {
  const app = makeApp({ packsDir: join(import.meta.dirname, "..", "packs") });
  const admin = await startAdmin(app, BOOT);
  try {
    const api = async (token: string, method: string, path: string, body?: unknown) => {
      const r = await fetch(admin.url + path, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json() as any };
    };
    const hook = (await api(BOOT, "POST", "/api/hooks", { name: "CrowdStrike detections" })).json as { id: string };
    const listed = await api(BOOT, "GET", `/api/hooks/${hook.id}/drafts?pack=crowdstrike&limit=20`);
    const draft = (listed.json.drafts as { template_id: string; hash: string }[])[0]!;
    assert.ok(draft?.hash, JSON.stringify(listed.json));
    const wanted = { drafts: [{ template_id: draft.template_id, hash: draft.hash }] };

    const signIn = async (name: string) => String((await post(`${admin.url}/api/login`, { name, password: PASSWORD })).json.token);
    assert.equal((await api(BOOT, "POST", "/api/users", { name: "dana", role: "admin", password: PASSWORD })).status, 201);
    const dana = await signIn("dana");
    const sessions: [string, string][] = [];
    for (const role of ["viewer", "analyst", "approver"]) {
      assert.equal((await api(dana, "POST", "/api/users", { name: `u-${role}`, role, password: PASSWORD })).status, 201, role);
      sessions.push([`${role} session`, await signIn(`u-${role}`)]);
    }
    const minted = await api(dana, "POST", "/api/tokens", { name: "ci" });
    assert.equal(minted.status, 201, JSON.stringify(minted.json));

    for (const [who, token] of [...sessions, ["an admin's API token", String(minted.json.token)] as [string, string]]) {
      const r = await api(token, "POST", `/api/hooks/${hook.id}/drafts/approve`, wanted);
      assert.equal(r.status, 403, `${who}: ${r.status} ${JSON.stringify(r.json)}`);
    }
    assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM workflows").get() as { n: number }).n, 0);

    // The control: the signed-in admin passes the gate and is answered about the draft itself (its keys are not set).
    const person = await api(dana, "POST", `/api/hooks/${hook.id}/drafts/approve`, wanted);
    assert.deepEqual([person.status, person.json.refused?.[0]?.reason], [409, "not_ready"], JSON.stringify(person.json));
  } finally { await admin.close(); }
});
