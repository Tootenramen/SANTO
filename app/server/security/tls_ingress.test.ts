// SEC-5 end to end (security lane): the real ingress handler served over mutual TLS, as server/main.ts does when
// SANTO_TLS_* is set. A signed webhook from a CA-issued client certificate is accepted and its certificate identity lands
// in the event.received audit row; no certificate, or a self-signed one, never reaches the handler.
import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { tlsServerOptions } from "./tls.ts";
import { makeApp, signedHeaders } from "../../tests/helpers.ts";

const D = join(dirname(fileURLToPath(import.meta.url)), "testdata");
const pem = (f: string) => readFileSync(join(D, f), "utf8");

function post(port: number, path: string, body: string, headers: Record<string, string>, client?: [string, string]): Promise<{ status: number; hsts?: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: "127.0.0.1", port, path, method: "POST", agent: false, ca: pem("ca.crt"), headers: { "content-type": "application/json", ...headers },
      ...(client ? { cert: pem(client[0]), key: pem(client[1]) } : {}) }, (res) => { res.resume(); res.on("end", () => resolve({ status: res.statusCode!, hsts: res.headers["strict-transport-security"] as string | undefined })); });
    req.on("error", reject);
    req.end(body);
  });
}

test("mTLS ingress: a CA-issued client certificate is accepted and recorded in the audit; others never reach the handler", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "siem", auth: "santo" });
  let reached = 0;
  const srv = https.createServer(tlsServerOptions({ cert: pem("server.crt"), key: pem("server-key.pem"), clientCa: pem("ca.crt") }), (req, res) => {
    reached++;
    app.ingress.handle(req, res).catch(() => { res.writeHead(500); res.end(); });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as AddressInfo).port;
  try {
    const body = JSON.stringify({ alert: "x" });
    const ok = await post(port, `/hook/${hook.id}`, body, signedHeaders(hook.secret!, body), ["client.crt", "client-key.pem"]);
    assert.equal(ok.status, 202);
    assert.equal(ok.hsts, "max-age=31536000; includeSubDomains");
    const row = app.db.prepare("SELECT data_json FROM audit WHERE action='event.received'").get() as { data_json: string };
    const cc = JSON.parse(row.data_json).client_cert;
    assert.equal(cc.cn, "siem-forwarder");
    assert.equal(cc.issuer_cn, "SANTO TEST CA (do not trust)");
    assert.match(cc.fingerprint256, /^[0-9a-f]{64}$/);
    await assert.rejects(post(port, `/hook/${hook.id}`, body, signedHeaders(hook.secret!, body)));
    await assert.rejects(post(port, `/hook/${hook.id}`, body, signedHeaders(hook.secret!, body), ["rogue.crt", "rogue-key.pem"]));
    assert.equal(reached, 1, "only the authorised client reached the handler");
    const bad = await post(port, `/hook/${hook.id}`, body, { "x-santo-signature": "t=1,v1=00" }, ["client.crt", "client-key.pem"]);
    assert.equal(bad.status, 401, "mTLS does not replace the webhook signature");
    assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 1);
  } finally { srv.closeAllConnections(); await new Promise<void>((r) => srv.close(() => r())); }
});
