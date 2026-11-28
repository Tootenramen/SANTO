// SEC-5 tests (security lane): built-in TLS and mutual TLS with the TEST-ONLY certificates in ./testdata.
import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { tlsServerOptions, tlsFromEnv, transportHeaders, clientIdentity } from "./tls.ts";

const D = join(dirname(fileURLToPath(import.meta.url)), "testdata");
const pem = (f: string) => readFileSync(join(D, f), "utf8");

function serve(mtls: boolean) {
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    const s = https.createServer(tlsServerOptions({ cert: pem("server.crt"), key: pem("server-key.pem"), clientCa: mtls ? pem("ca.crt") : undefined }), (req, res) => {
      res.writeHead(200, { "content-type": "application/json", ...transportHeaders(req) });
      res.end(JSON.stringify({ who: clientIdentity(req) }));
    });
    s.listen(0, "127.0.0.1", () => resolve({ port: (s.address() as AddressInfo).port, close: () => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }) }));
  });
}
function get(port: number, o: https.RequestOptions = {}): Promise<{ status: number; hsts?: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: "127.0.0.1", port, path: "/", agent: false, ca: pem("ca.crt"), ...o }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode!, hsts: res.headers["strict-transport-security"] as string | undefined, body }));
    });
    req.on("error", reject);
    req.end();
  });
}
const err = async (p: Promise<unknown>) => { try { await p; return "connected"; } catch (e) { return (e as NodeJS.ErrnoException).code ?? (e as Error).message; } };

test("tls: serves over TLS 1.2+ with HSTS; an untrusted CA and TLS 1.1 are refused", async () => {
  const s = await serve(false);
  try {
    const r = await get(s.port);
    assert.equal(r.status, 200);
    assert.equal(r.hsts, "max-age=31536000; includeSubDomains");
    assert.deepEqual(JSON.parse(r.body), { who: null });
    assert.equal(await err(get(s.port, { ca: undefined })), "UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    assert.notEqual(await err(get(s.port, { maxVersion: "TLSv1.1", minVersion: "TLSv1" })), "connected");
  } finally { await s.close(); }
});

test("tls: mutual TLS admits only a client certificate from the configured CA, and identifies it", async () => {
  const s = await serve(true);
  try {
    const ok = await get(s.port, { cert: pem("client.crt"), key: pem("client-key.pem") });
    assert.equal(ok.status, 200);
    const who = JSON.parse(ok.body).who;
    assert.equal(who.cn, "siem-forwarder");
    assert.equal(who.issuer_cn, "SANTO TEST CA (do not trust)");
    assert.match(who.fingerprint256, /^[0-9a-f]{64}$/);
    assert.notEqual(await err(get(s.port)), "connected", "no client certificate");
    assert.notEqual(await err(get(s.port, { cert: pem("rogue.crt"), key: pem("rogue-key.pem") })), "connected", "self-signed client certificate");
  } finally { await s.close(); }
});

test("tls: configuration from the environment fails closed on half settings", () => {
  assert.equal(tlsFromEnv({}), null);
  assert.throws(() => tlsFromEnv({ SANTO_TLS_CERT: join(D, "server.crt") }), /both/);
  assert.throws(() => tlsFromEnv({ SANTO_TLS_CLIENT_CA: join(D, "ca.crt") }), /needs/);
  const c = tlsFromEnv({ SANTO_TLS_CERT: join(D, "server.crt"), SANTO_TLS_KEY: join(D, "server-key.pem"), SANTO_TLS_CLIENT_CA: join(D, "ca.crt") })!;
  assert.match(c.cert, /BEGIN CERTIFICATE/);
  const o = tlsServerOptions(c);
  assert.deepEqual([o.minVersion, o.requestCert, o.rejectUnauthorized], ["TLSv1.2", true, true]);
  assert.equal(tlsServerOptions({ cert: c.cert, key: c.key }).requestCert, undefined);
});
