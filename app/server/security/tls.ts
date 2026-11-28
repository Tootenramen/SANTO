// Transport security (SEC-5): optional built-in TLS for ingress, optional mutual TLS (only senders holding a certificate
// from the configured CA may connect), and the security headers the admin surface sends when it is served over TLS.
// The recommended production shape stays a reverse proxy terminating TLS in front of ingress; this is for small installs.
//   SANTO_TLS_CERT / SANTO_TLS_KEY   PEM files; both or neither
//   SANTO_TLS_CLIENT_CA                  PEM CA bundle; when set, ingress REQUIRES a client certificate signed by it
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { ServerOptions } from "node:https";
import type { IncomingMessage } from "node:http";
import type { TLSSocket } from "node:tls";

export type TlsConfig = { cert: string; key: string; clientCa?: string };

/** TLS 1.2+ only, Node's default modern cipher list, and when `clientCa` is given: client certificate required and verified. */
export function tlsServerOptions(c: TlsConfig): ServerOptions {
  const o: ServerOptions = { cert: c.cert, key: c.key, minVersion: "TLSv1.2", honorCipherOrder: true };
  if (c.clientCa) Object.assign(o, { ca: c.clientCa, requestCert: true, rejectUnauthorized: true });
  return o;
}

/** Reads the env vars above. Returns null when TLS is not configured; throws on a half configuration (fail closed). */
export function tlsFromEnv(env: Record<string, string | undefined> = process.env): TlsConfig | null {
  const certF = env.SANTO_TLS_CERT, keyF = env.SANTO_TLS_KEY, caF = env.SANTO_TLS_CLIENT_CA;
  if (!certF && !keyF) {
    if (caF) throw new Error("SANTO_TLS_CLIENT_CA needs SANTO_TLS_CERT and SANTO_TLS_KEY");
    return null;
  }
  if (!certF || !keyF) throw new Error("set both SANTO_TLS_CERT and SANTO_TLS_KEY, or neither");
  return { cert: readFileSync(certF, "utf8"), key: readFileSync(keyF, "utf8"), clientCa: caF ? readFileSync(caF, "utf8") : undefined };
}

/** Headers for responses served over TLS. HSTS is only meaningful (and only sent) on a TLS connection. */
export function transportHeaders(req: IncomingMessage): Record<string, string> {
  return (req.socket as TLSSocket).encrypted ? { "strict-transport-security": "max-age=31536000; includeSubDomains" } : {};
}

/** The verified client certificate's identity, for the audit trail of an mTLS ingress request; null without one. */
export function clientIdentity(req: IncomingMessage): { cn: string; fingerprint256: string; issuer_cn: string } | null {
  const s = req.socket as TLSSocket;
  if (!s.encrypted || !s.authorized) return null;
  const c = s.getPeerCertificate();
  if (!c || !c.raw) return null;
  const cn = (v: unknown) => String(Array.isArray(v) ? v[0] : v ?? "").slice(0, 200);
  return { cn: cn(c.subject?.CN), issuer_cn: cn(c.issuer?.CN), fingerprint256: createHash("sha256").update(c.raw).digest("hex") };
}
