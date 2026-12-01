// SANTO-CORE-2: OpenAPI -> pack. Every good fixture must validate, stay verified:false, never store a credential, and pass the mock proof;
// every bad fixture must be refused with a named reason. Timing is measured and printed (not asserted to a made-up budget beyond a loose cap).
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../app.ts";
import { generateFromOpenApi, openApiToExamples } from "./openapi.ts";
import { mockTest } from "./mocktest.ts";
import { validatePack } from "./packs.ts";
import { GOOD, BAD } from "./openapi_fixtures.ts";

test("corpus is at least 10 good specs plus the refusals", () => {
  assert.ok(Object.keys(GOOD).length >= 10, `${Object.keys(GOOD).length} good`);
  assert.ok(Object.keys(BAD).length >= 5);
});

test("good specs: valid, unverified, credential-free, proven against a local mock; timings measured", async () => {
  const rows: string[] = [];
  for (const [name, spec] of Object.entries(GOOD)) {
    const g = generateFromOpenApi(spec);
    assert.equal(g.ok, true, `${name}: ${JSON.stringify(g.errors)} ${JSON.stringify(g.openapi_skipped)}`);
    assert.deepEqual(validatePack(g.pack), [], name);
    assert.equal(g.pack!.verified, false, name);
    const text = JSON.stringify(g.pack);
    assert.ok(!/\$TOKEN|\$API_KEY|\$BASIC_B64/.test(text), `${name}: env placeholder leaked into the pack`);
    const m = await mockTest(g.pack!, g.cases, createApp);
    assert.deepEqual(m.results.filter((r) => !r.ok), [], `${name}: mock proof`);
    rows.push(`${name}: ops=${g.operations} built=${g.examples_built} skipped=${g.openapi_skipped.length} gen=${g.ms.toFixed(1)}ms checks=${m.results.length} secrets=${g.pack!.secrets!.length}`);
    assert.ok(g.ms < 2000, `${name} generation took ${g.ms}ms`);
  }
  console.log("openapi timing:\n  " + rows.join("\n  "));
});

test("specifics: auth maps to secret names, mutating ops need approval, oversized specs are capped and reported", () => {
  const t = generateFromOpenApi(GOOD.tickets!);
  const acts = Object.values(t.pack!.actions) as any[];
  assert.ok(acts.some((a) => a.requires_approval), "POST/DELETE need approval");
  assert.ok(acts.some((a) => !a.requires_approval), "GET is plain");
  assert.ok(t.pack!.secrets!.some((s) => /TOKEN/.test(s)));
  assert.deepEqual(t.pack!.egress_hosts, ["tickets.example"]);
  assert.equal(generateFromOpenApi(GOOD.servervars!).pack!.config!.base_url, "https://acme.tenant.example");
  const big = generateFromOpenApi(GOOD.bigpaths!);
  assert.equal(big.operations, 30);
  assert.equal(generateFromOpenApi({ ...GOOD.bigpaths!, paths: Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`/r${i}`, { get: { responses: {} } }])) }).openapi_skipped.length, 5);
});

test("bad specs are refused with a named reason, never guessed", () => {
  for (const [name, b] of Object.entries(BAD)) {
    const g = generateFromOpenApi(b.doc);
    assert.equal(g.ok, false, name);
    assert.match(g.errors.join(" "), b.reason, name);
    assert.equal(g.pack, undefined, name);
  }
});

test("one bad operation is skipped, the rest still generate (partial failure is reported)", () => {
  const spec = structuredClone(GOOD.tickets!) as any;
  spec.paths["/upload"] = { post: { security: [{ b: [] }], requestBody: { content: { "multipart/form-data": { schema: { type: "object" } } } }, responses: {} } };
  const g = generateFromOpenApi(spec);
  assert.equal(g.ok, true);
  assert.deepEqual(g.openapi_skipped.map((s) => s.op), ["POST /upload"]);
  assert.equal(openApiToExamples(spec).examples.length, 4);
});

test("a quote or shell metacharacters in an example value cannot escape the synthetic curl", () => {
  const g = generateFromOpenApi(GOOD.quoted!);
  assert.equal(g.ok, true, JSON.stringify(g.errors));
  assert.ok(!g.pack!.egress_hosts.some((h) => h !== "q.example"));
});

test("POST /api/packs/generate accepts {openapi}: mock-proven pack back, bad spec is a 422 with the reason", async () => {
  const { makeApp, listen } = await import("../../tests/helpers.ts");
  const { makeAdmin } = await import("../http/admin.ts");
  const app = makeApp({ dbPath: ":memory:" });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, "boot-token-000000000000", hosts, {})(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  const h = { authorization: "Bearer boot-token-000000000000", "content-type": "application/json" };
  try {
    const r = await fetch(`${s.url}/api/packs/generate`, { method: "POST", headers: h, body: JSON.stringify({ openapi: GOOD.tickets }) });
    const j = await r.json() as any;
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.equal(j.pack.verified, false);
    assert.equal(j.mock.ok, true);
    const bad = await fetch(`${s.url}/api/packs/generate`, { method: "POST", headers: h, body: JSON.stringify({ openapi: { swagger: "2.0" } }) });
    assert.equal(bad.status, 422);
    assert.match(JSON.stringify(await bad.json()), /Swagger/);
  } finally { await s.close(); }
});

test("allOf self-ref fan-out is bounded (N=200 finishes fast)", () => {
  const A = { allOf: Array.from({ length: 200 }, () => ({ $ref: "#/components/schemas/A" })) };
  const doc = { openapi: "3.0.0", info: { title: "t", version: "1" }, servers: [{ url: "https://api.example.com" }],
    paths: { "/x": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/A" } } } }, responses: { "200": { description: "ok" } } } } },
    components: { schemas: { A } } };
  const t0 = Date.now();
  openApiToExamples(doc);
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
});
