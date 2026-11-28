// Ingress pre-check (security): a request missing its scheme's header is refused before the body is read and counted as a
// failure; a real, signed delivery from the same address still gets through afterwards (QA-10 holds).
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress, post, signedHeaders } from "../../tests/helpers.ts";

test("ingress: missing scheme header -> 401 before the body (audited missing-header); signed delivery still accepted", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const h = app.createHook({ name: "h" }); // santo HMAC
    const url = ing.url + h.url;
    const statuses: number[] = [];
    for (let i = 0; i < 40; i++) statuses.push((await post(url, { i })).status);
    assert.equal(statuses[0], 401);
    assert.ok(statuses.slice(31).every((s) => s === 429), "after the failure budget, header-less floods get 429");
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='hook.rejected' AND json_extract(data_json,'$.reason')='missing-header'").get());
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n, 0);
    const body = { real: true };
    assert.equal((await post(url, body, signedHeaders(h.secret!, body))).status, 202, "a real sender is never locked out");
  } finally { await ing.close(); }
});
