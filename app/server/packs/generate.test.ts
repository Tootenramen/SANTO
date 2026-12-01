// FR33 Bible F12: connector generation. Every generated pack must (1) validate, (2) never contain a credential that was in the
// example call, (3) be PROVEN against a local mock to send exactly what the example sent and to fail closed on bad input,
// (4) stay verified:false. Refusals (cookie auth, raw bodies, a second host) must be explicit, never guessed.
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../app.ts";
import { generatePack, parseCurl } from "./generate.ts";
import { mockTest } from "./mocktest.ts";
import { validatePack } from "./packs.ts";

const proven = async (g: ReturnType<typeof generatePack>) => {
  assert.equal(g.ok, true, JSON.stringify(g.errors));
  assert.deepEqual(validatePack(g.pack), []);
  assert.equal(g.pack!.verified, false, "never claims to be verified");
  const m = await mockTest(g.pack!, g.cases, createApp);
  assert.deepEqual(m.results.filter((r) => !r.ok), [], "every mock case passes");
  assert.ok(m.results.length >= 5, `ran ${m.results.length} checks`);
  return m;
};

test("parseCurl: quotes, continuations, flags that matter, flags that do not", () => {
  const p = parseCurl(`curl -s -L -X PUT \\\n  -H "Authorization: Bearer abc" -H 'Content-Type: application/json' \\\n  -d '{"a":"its"}' --compressed https://x.example/v1/a/b`);
  assert.equal(p.method, "PUT");
  assert.equal(p.url, "https://x.example/v1/a/b");
  assert.deepEqual(p.headers, [["Authorization", "Bearer abc"], ["Content-Type", "application/json"]]);
  assert.throws(() => parseCurl("wget https://x.example"), /must start with curl/);
  assert.throws(() => parseCurl("curl -H 'oops https://x.example"), /unterminated/);
  assert.equal(parseCurl("curl https://x.example/a -d 'k=v'").method, "POST", "a body implies POST");
  assert.equal(parseCurl("curl -G https://x.example/a -d 'k=v'").url, "https://x.example/a?k=v", "-G moves the data into the query");
});

test("bearer GET with a path parameter and query defaults: proven on the mock, token never stored", async () => {
  const g = generatePack([{ curl: `curl "https://api.acme-hr.example/v1/employees/{id}?expand=manager&limit=25" -H "Authorization: Bearer abc123LITERALtoken"`, response: { name: "Ada", active: true, nested: { x: 1 } } }]);
  const m = await proven(g);
  assert.equal(g.pack!.id, "acme_hr");
  assert.deepEqual(g.pack!.secrets, ["ACME_HR_TOKEN"]);
  assert.deepEqual(g.pack!.egress_hosts, ["api.acme-hr.example"]);
  assert.ok(!JSON.stringify(g).includes("abc123LITERALtoken"), "the credential from the example appears nowhere in the result");
  assert.ok(g.notes.some((n) => /credential was in the Authorization header.*ACME_HR_TOKEN/.test(n)));
  const a = Object.values(g.pack!.actions)[0]!;
  assert.match(a.http.url, /^\{\{ config\.base_url \}\}\/v1\/employees\/\{\{ input\.id \}\}\?expand=\{\{ default\(input\.expand, 'manager'\) \}\}&limit=\{\{ default\(input\.limit, 25\) \}\}$/);
  assert.equal(a.requires_approval, undefined, "a GET needs no approval");
  assert.deepEqual(a.output, { name: "{{ response.body.name }}", active: "{{ response.body.active }}" }, "scalars only, from the response example");
  assert.ok(m.results.some((r) => /rejects bad input/.test(r.label) && r.ok));
});

test("POST JSON with an api-key header and a password field: approval required, both credentials become secrets", async () => {
  const g = generatePack([{ curl: `curl -X POST https://desk.acme.example/rest/api/issues -H "X-Api-Key: sekret999" -H "Content-Type: application/json" -d '{"title":"hi","priority":3,"labels":["a","b"],"password":"pw-123"}'` }]);
  await proven(g);
  const a = Object.values(g.pack!.actions)[0]!;
  assert.equal(a.requires_approval, true, "a POST that is not clearly a read waits for a human");
  assert.deepEqual([...g.pack!.secrets!].sort(), ["DESK_ACME_PASSWORD", "DESK_ACME_X_API_KEY"]);
  const text = JSON.stringify(g);
  assert.ok(!text.includes("sekret999") && !text.includes("pw-123"), "no credential value anywhere");
  assert.deepEqual((a.input_schema.properties as Record<string, { type: string }>).priority, { type: "integer" });
  assert.deepEqual((a.input_schema.properties as Record<string, { type: string }>).labels?.type, "array");
});

test("form body with -u basic auth: base64 secret named, password not stored", async () => {
  const g = generatePack([{ curl: `curl -u admin:hunter2 -d 'ip=1.2.3.4&reason=scan' https://fw01.corp.example/api/blocklist` }]);
  await proven(g);
  const a = Object.values(g.pack!.actions)[0]!;
  assert.equal(a.http.body_encoding, "form");
  assert.deepEqual(g.pack!.secrets, ["FW01_CORP_BASIC_B64"]);
  assert.ok(!JSON.stringify(g).includes("hunter2"));
  assert.ok(g.notes.some((n) => /base64\(user:password\)/.test(n)));
});

test("a credential in the query string becomes a secret in the URL, not an input", async () => {
  const g = generatePack([{ curl: `curl "https://intel.example.org/v2/lookup?api_key=LIVE-KEY-777&ip=8.8.8.8"` }]);
  await proven(g);
  const a = Object.values(g.pack!.actions)[0]!;
  assert.match(a.http.url, /api_key=\{\{ secrets\.INTEL_API_KEY \}\}/);
  assert.ok(!JSON.stringify(g).includes("LIVE-KEY-777"));
});

test("several examples make one pack with unique action names; POST search is read_only, DELETE needs approval", async () => {
  const H = `-H "Authorization: Bearer t"`;
  const g = generatePack([
    { curl: `curl https://api.svc.example/v1/users ${H}` },
    { curl: `curl https://api.svc.example/v1/users/{id} ${H}` },
    { curl: `curl -X POST https://api.svc.example/v1/users/search ${H} -H "Content-Type: application/json" -d '{"q":"ada"}'` },
    { curl: `curl -X DELETE https://api.svc.example/v1/users/{id} ${H}` },
  ]);
  await proven(g);
  const acts = g.pack!.actions as Record<string, { requires_approval?: boolean; read_only?: boolean }>;
  assert.equal(Object.keys(acts).length, 4, "four distinct action names: " + Object.keys(acts).join(","));
  assert.equal(Object.values(acts).filter((a) => a.read_only).length, 1);
  assert.equal(Object.values(acts).filter((a) => a.requires_approval).length, 1);
});

test("refusals are explicit: cookie auth, raw body, a second host, not curl, nothing at all", () => {
  const g = generatePack([
    { curl: `curl https://api.one.example/a -H "Authorization: Bearer t"` },
    { curl: `curl https://api.one.example/b -H "Cookie: JSESSIONID=1"` },
    { curl: `curl -X POST https://api.one.example/c -H "Content-Type: text/plain" -d 'just some text'` },
    { curl: `curl https://api.two.example/d` },
    { curl: `fetch("https://api.one.example")` },
  ]);
  assert.equal(g.ok, true);
  assert.equal(Object.keys(g.pack!.actions).length, 1, "only the honest one became an action");
  assert.deepEqual(g.skipped.map((s) => s.index), [1, 2, 3, 4]);
  assert.match(g.skipped[0]!.reason, /cookie/);
  assert.match(g.skipped[1]!.reason, /neither JSON nor form/);
  assert.match(g.skipped[2]!.reason, /one pack talks to one host/);
  assert.match(g.skipped[3]!.reason, /must start with curl/);
  assert.equal(generatePack([]).ok, false);
  assert.equal(generatePack([{ curl: "nope" }]).ok, false);
});

test("a hostile example cannot widen the pack: egress stays the single example host, TLS flag ignored", () => {
  const g = generatePack([{ curl: `curl -k https://api.one.example/a -H "Host: evil.example" -H "X-Forwarded-Host: evil.example"` }]);
  assert.equal(g.ok, true);
  assert.deepEqual(g.pack!.egress_hosts, ["api.one.example"]);
  assert.ok(g.notes.some((n) => /-k/.test(n)));
  assert.ok(!Object.values(g.pack!.actions)[0]!.http.headers?.Host, "Host header is never forwarded");
});

test("admin API: generate previews and proves, install writes to the DATA dir (never the repo packs/), refuses duplicates", async () => {
  const { makeApp, startAdmin } = await import("../../tests/helpers.ts");
  const { existsSync } = await import("node:fs");
  const { join } = await import("node:path");
  const app = makeApp();
  const adm = await startAdmin(app, "tok");
  try {
    const hdr = { authorization: "Bearer tok", "content-type": "application/json" };
    const gen = await fetch(adm.url + "/api/packs/generate", { method: "POST", headers: hdr, body: JSON.stringify({ examples: [{ curl: "curl https://api.zed.example/v1/ping -H 'Authorization: Bearer x'" }] }) });
    assert.equal(gen.status, 200);
    const g = await gen.json() as { pack: { id: string }; mock: { ok: boolean }; secrets_needed: string[] };
    assert.equal(g.mock.ok, true);
    assert.equal(g.pack.id, "zed");
    assert.equal(app.packs.byId.has("zed"), false, "generate installs nothing");
    const bad = await fetch(adm.url + "/api/packs/generate", { method: "POST", headers: hdr, body: JSON.stringify({ examples: [{ curl: "wget nope" }] }) });
    assert.equal(bad.status, 422);
    const ins = await fetch(adm.url + "/api/packs/install", { method: "POST", headers: hdr, body: JSON.stringify({ pack: g.pack }) });
    assert.equal(ins.status, 201);
    assert.equal(app.packs.byId.has("zed"), true, "loaded after install");
    assert.equal(app.packs.byId.get("zed")!.verified, false);
    assert.ok(existsSync(join(app.packs.extraDir!, "zed.json")), "written to the data dir");
    assert.ok(!existsSync(join(app.packs.dir, "zed.json")), "never written to the repo's packs/");
    const again = await fetch(adm.url + "/api/packs/install", { method: "POST", headers: hdr, body: JSON.stringify({ pack: g.pack }) });
    assert.equal(again.status, 422, "an existing id is refused, never overwritten");
    const evil = await fetch(adm.url + "/api/packs/install", { method: "POST", headers: hdr, body: JSON.stringify({ pack: { ...g.pack, id: "../x", egress_hosts: ["*"] } }) });
    assert.equal(evil.status, 422, "an invalid pack is refused");
    assert.equal(app.audit.verify().ok, true);
  } finally { await adm.close(); }
});
