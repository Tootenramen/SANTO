// CORE-8 proof: pack auth helpers. SigV4 against AWS's published test vector; OAuth2 client-credentials against a mock IdP
// (fetched once, cached, refreshed on expiry and on a 401, never recorded); form-urlencoded bodies; loader refusals.
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp } from "../../tests/helpers.ts";
import { sigv4, formEncode, validateAuth, TokenCache } from "./auth.ts";
import { validatePack } from "./packs.ts";

test("aws_sigv4: matches the AWS SigV4 test suite vector get-vanilla", () => {
  const h = sigv4({ method: "GET", url: "https://example.amazonaws.com/", headers: {} },
    { type: "aws_sigv4", access_key_id: "AKIDEXAMPLE", secret_access_key: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", region: "us-east-1", service: "service" }, Date.UTC(2015, 7, 30, 12, 36, 0));
  assert.equal(h["x-amz-date"], "20150830T123600Z");
  assert.equal(h.authorization, "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31");
});

test("form bodies: flat fields, arrays repeat the key, null omitted, nested objects refused", () => {
  assert.equal(formEncode({ To: "+15550001", Body: "a b&c=d", n: 3, ok: true, skip: null, to: ["x@y.z", "q@r.s"] }), "To=%2B15550001&Body=a+b%26c%3Dd&n=3&ok=true&to=x%40y.z&to=q%40r.s");
  assert.throws(() => formEncode({ a: { b: 1 } }), /must be a string/);
  assert.throws(() => formEncode("x"), /must be an object/);
});

test("pack loader: auth blocks are validated (type, fields, declared secrets)", () => {
  const base = { id: "p", name: "P", version: "1", egress_hosts: ["idp.example.com"], actions: { a: { input_schema: { type: "object" }, http: { url: "https://idp.example.com/x" } } } };
  assert.deepEqual(validateAuth({ type: "basic" }), ["auth.type must be one of oauth2_client_credentials, aws_sigv4, duo_hmac"]);
  assert.match(validateAuth({ type: "aws_sigv4", access_key_id: "a", secret_access_key: "b", region: "r" }).join(), /auth.service required/);
  assert.match(validateAuth({ type: "oauth2_client_credentials", token_url: "u", client_id: "a", client_secret: "b", extra: 1 }).join(), /auth.extra is not a field/);
  const undeclared = validatePack({ ...base, secrets: ["ID"], auth: { type: "oauth2_client_credentials", token_url: "https://idp.example.com/t", client_id: "{{ secrets.ID }}", client_secret: "{{ secrets.SECRET }}" } });
  assert.match(undeclared.join(), /auth: uses secret "SECRET" not declared/);
  assert.deepEqual(validatePack({ ...base, secrets: ["ID", "SECRET"], auth: { type: "oauth2_client_credentials", token_url: "https://idp.example.com/t", client_id: "{{ secrets.ID }}", client_secret: "{{ secrets.SECRET }}" } }), []);
  assert.match(validatePack({ ...base, actions: { a: { input_schema: { type: "object" }, http: { url: "https://idp.example.com/x", body_encoding: "xml" } } } }).join(), /body_encoding must be json or form/);
});

function packApp(pack: Record<string, unknown>, port: number, clock: { t: number }) {
  const dir = join(tmp(), "packs"); mkdirSync(dir);
  writeFileSync(join(dir, `${pack.id}.json`), JSON.stringify(pack));
  const app = makeApp({ packsDir: dir, now: () => clock.t });
  assert.deepEqual(app.packs.errors, []);
  app.configurePack(String(pack.id), { config: { base: `http://127.0.0.1:${port}` }, egress_hosts: [`127.0.0.1:${port}`] });
  return app;
}

test("oauth2_client_credentials: one token fetch for many calls, refreshed after expiry and once on 401, never recorded", async () => {
  const seen: { path: string; auth?: string; body: string }[] = [];
  let issued = 0, revokeFirst = false;
  const srv = await listen(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    seen.push({ path: req.url!, auth: req.headers.authorization, body });
    if (req.url === "/oauth2/token") { issued++; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ access_token: `tok-secret-${issued}-abcdef`, token_type: "Bearer", expires_in: 3600 })); return; }
    if (revokeFirst && req.headers.authorization === `Bearer tok-secret-${issued}-abcdef` && issued === 1) { res.statusCode = 401; res.end("{}"); return; }
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true }));
  });
  try {
    const clock = { t: 1_800_000_000_000 };
    const app = packApp({ id: "graph", name: "Graph", version: "1", secrets: ["GRAPH_ID", "GRAPH_SECRET"], egress_hosts: ["graph.example.com"], config: { base: "https://graph.example.com" },
      auth: { type: "oauth2_client_credentials", token_url: "{{ config.base }}/oauth2/token", client_id: "{{ secrets.GRAPH_ID }}", client_secret: "{{ secrets.GRAPH_SECRET }}", scope: "https://graph.example.com/.default" },
      actions: { me: { input_schema: { type: "object", properties: { u: { type: "string" } } }, http: { url: "{{ config.base }}/users/{{ input.u }}" } } } }, srv.port, clock);
    app.secrets.set("GRAPH_ID", "client-id-1234"); app.secrets.set("GRAPH_SECRET", "client-secret-5678");
    const call = () => app.engine.invokeAction("graph.me", { u: "bob" }, { run: "run_t", step: "s" });
    const [a, b] = await Promise.all([call(), call()]);
    await call();
    assert.equal(issued, 1, "concurrent and repeated calls share one token");
    const tokReq = seen.find((x) => x.path === "/oauth2/token")!;
    assert.deepEqual(Object.fromEntries(new URLSearchParams(tokReq.body)), { grant_type: "client_credentials", scope: "https://graph.example.com/.default", client_id: "client-id-1234", client_secret: "client-secret-5678" });
    assert.deepEqual(seen.filter((x) => x.path === "/users/bob").map((x) => x.auth), Array(3).fill("Bearer tok-secret-1-abcdef"));
    assert.ok(a.masks.includes("tok-secret-1-abcdef") && b.masks.includes("tok-secret-1-abcdef"), "the token is masked like a secret");
    clock.t += 3600_000; // past expiry (refreshed 60 s early)
    await call();
    assert.equal(issued, 2);
    // Server-side revocation: the cached token gets a 401 -> one refresh, one retry.
    app.engine.tokens = new TokenCache(() => clock.t); issued = 0; seen.length = 0; revokeFirst = true;
    await call();
    assert.deepEqual(seen.map((x) => `${x.path} ${x.auth ?? ""}`), ["/oauth2/token ", "/users/bob Bearer tok-secret-1-abcdef", "/oauth2/token ", "/users/bob Bearer tok-secret-2-abcdef"]);
    // End to end through a workflow: the token and client secret never land in step records or the audit log.
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "g", type: "action", action: "graph.me", input: { u: "alice" } }] }).ok, true);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    await app.engine.idle();
    const dump = JSON.stringify(app.db.prepare("SELECT input_json, output_json FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all());
    assert.match(dump, /users\/alice/);
    assert.doesNotMatch(dump, /tok-secret-|client-secret-5678/);
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='oauth2.token'").get());
  } finally { await srv.close(); }
});

test("oauth2_client_credentials: a token endpoint failure fails the step without calling the API; dry runs never fetch", async () => {
  const paths: string[] = [];
  const srv = await listen((req, res) => { paths.push(req.url!); res.statusCode = req.url === "/oauth2/token" ? 400 : 200; res.end('{"error":"invalid_client"}'); });
  try {
    const clock = { t: 1_800_000_000_000 };
    const app = packApp({ id: "edr", name: "EDR", version: "1", secrets: ["CID", "CSEC"], egress_hosts: ["edr.example.com"], config: { base: "https://edr.example.com" },
      auth: { type: "oauth2_client_credentials", token_url: "{{ config.base }}/oauth2/token", client_id: "{{ secrets.CID }}", client_secret: "{{ secrets.CSEC }}", client_auth: "basic" },
      actions: { contain: { input_schema: { type: "object" }, http: { method: "POST", url: "{{ config.base }}/contain", body: { ids: ["h1"] } } } } }, srv.port, clock);
    app.secrets.set("CID", "cid-0001"); app.secrets.set("CSEC", "csec-0002");
    const dry = await app.engine.invokeAction("edr.contain", {}, { run: "run_d", step: "s", dry: true });
    assert.equal((dry.record as { request: { headers: Record<string, string> } }).request.headers.authorization, "Bearer dry-run-token");
    assert.deepEqual(paths, [], "dry run sends nothing, not even the token request");
    await assert.rejects(app.engine.invokeAction("edr.contain", {}, { run: "run_t", step: "s" }), /oauth2_token_failed: token endpoint answered 400/);
    assert.deepEqual(paths, ["/oauth2/token"]);
  } finally { await srv.close(); }
});

test("form bodies and aws_sigv4 end to end: exact bytes on the wire, signature over those bytes, secret key masked", async () => {
  const got: { path: string; ct?: string; body: string; headers: Record<string, unknown> }[] = [];
  const srv = await listen(async (req, res) => { let body = ""; for await (const c of req) body += c; got.push({ path: req.url!, ct: req.headers["content-type"], body, headers: req.headers }); res.end("{}"); });
  try {
    const clock = { t: Date.UTC(2026, 9, 27, 10, 0, 0) };
    const app = packApp({ id: "sms", name: "SMS", version: "1", secrets: ["AK", "SK"], egress_hosts: ["api.example.com"], config: { base: "https://api.example.com" },
      auth: { type: "aws_sigv4", access_key_id: "{{ secrets.AK }}", secret_access_key: "{{ secrets.SK }}", region: "eu-west-1", service: "sns" },
      actions: {
        send: { input_schema: { type: "object", required: ["to", "text"], properties: { to: { type: "string" }, text: { type: "string" } } },
          http: { method: "POST", url: "{{ config.base }}/send?Version=2010-03-31&Action=Publish", body_encoding: "form", body: { To: "{{ input.to }}", Body: "{{ input.text }}" } } },
      } }, srv.port, clock);
    app.secrets.set("AK", "AKIAEXAMPLE0001"); app.secrets.set("SK", "very/secret+key/0000000000");
    const r = await app.engine.invokeAction("sms.send", { to: "+15550001", text: "isolate & page" }, { run: "run_t", step: "s" });
    const w = got[0]!;
    assert.equal(w.ct, "application/x-www-form-urlencoded");
    assert.equal(w.body, "To=%2B15550001&Body=isolate+%26+page");
    assert.equal(w.headers["x-amz-date"], "20261027T100000Z");
    const expect = sigv4({ method: "POST", url: `http://127.0.0.1:${srv.port}/send?Version=2010-03-31&Action=Publish`, headers: { "content-type": "application/x-www-form-urlencoded" }, body: w.body },
      { type: "aws_sigv4", access_key_id: "AKIAEXAMPLE0001", secret_access_key: "very/secret+key/0000000000", region: "eu-west-1", service: "sns" }, clock.t);
    assert.equal(w.headers.authorization, expect.authorization, "signed over the bytes actually sent, with the host the server saw");
    assert.match(String(w.headers.authorization), /SignedHeaders=content-type;host;x-amz-date,/);
    assert.ok(r.masks.includes("very/secret+key/0000000000"));
  } finally { await srv.close(); }
});

test("duo_hmac: matches duo_client_python's test_hmac_sha1 vector (HMAC-SHA1, sorted RFC 3986 params, Basic ikey:sig)", async () => {
  const { duoSign, rfc2822 } = await import("./auth.ts");
  assert.equal(rfc2822(Date.UTC(2012, 11, 7, 17, 18, 0)), "Fri, 07 Dec 2012 17:18:00 -0000");
  const params: [string, string][] = [
    ["䚚⡻㗐軳朧倪ࠐ킑È셰", "ཅ᩶㐚敌숿鬉ꯢ荃ᬧ惐"],
    ["瑉繋쳻姿﹟获귌逌쿑砓", "趷倢鋓䋯⁽蜰곾嘗ॆ丰"],
    ["瑰錔逜麮䃘䈁苘豰ᴱꁂ", "៙ந鍘꫟ꐪ䢾ﮖ濩럿㋳"],
    ["싅Ⱍ☠㘗隳F蘅⃨갡头", "ﮩ䆪붃萋☕㹮攭ꢵ핫U"],
  ];
  const h = duoSign({ method: "PoSt", url: "https://foO.BAr52.cOm/Foo/BaR2/qux", body: new URLSearchParams(params).toString() },
    { type: "duo_hmac", integration_key: "test_ikey", secret_key: "gtdfxv9YgVBYcF6dl2Eq17KUQJN2PLM2ODVTkvoT" }, Date.UTC(2012, 11, 7, 17, 18, 0));
  assert.equal(h.authorization, "Basic dGVzdF9pa2V5OmYwMTgxMWNiYmY5NTYxNjIzYWI0NWI4OTMwOTYyNjdmZDQ2YTUxNzg=");
  assert.equal(h.date, "Fri, 07 Dec 2012 17:18:00 -0000");
});
