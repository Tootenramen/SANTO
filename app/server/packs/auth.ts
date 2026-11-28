// CORE-8 pack auth helpers: declarative, engine-side request authentication for packs. A pack declares `auth` as DATA; the engine
// does the crypto and the token exchange. Credentials come only from the pack's declared secrets and config (never from input,
// the event or other steps), and every derived credential (access token, signature key) is masked in records like a secret.
//   * oauth2_client_credentials: token fetched from token_url (pack egress applies), cached until shortly before expiry, refreshed
//     once on a 401; injected as `authorization: Bearer <token>` unless the action sets its own authorization header.
//   * duo_hmac: Duo-style request signing (HMAC-SHA1 over date, method, host, path and sorted params; HTTP Basic ikey:signature).
//   * aws_sigv4: AWS Signature Version 4 over the final request (method, path, sorted query, host/x-amz-* headers, body hash).
// Plus form-urlencoded bodies (`http.body_encoding: "form"`) for APIs such as Twilio and Mailgun.
import { createHash, createHmac } from "node:crypto";

export type OAuth2Auth = { type: "oauth2_client_credentials"; token_url: string; client_id: string; client_secret: string; scope?: string; audience?: string; client_auth?: "post" | "basic" };
export type SigV4Auth = { type: "aws_sigv4"; access_key_id: string; secret_access_key: string; session_token?: string; region: string; service: string };
export type DuoAuth = { type: "duo_hmac"; integration_key: string; secret_key: string };
export type PackAuth = OAuth2Auth | SigV4Auth | DuoAuth;

const FIELDS: Record<string, { required: string[]; optional: string[] }> = {
  oauth2_client_credentials: { required: ["token_url", "client_id", "client_secret"], optional: ["scope", "audience", "client_auth"] },
  aws_sigv4: { required: ["access_key_id", "secret_access_key", "region", "service"], optional: ["session_token"] },
  duo_hmac: { required: ["integration_key", "secret_key"], optional: [] },
};

/** Problems with a pack's `auth` block (shape only; secret declarations are checked by the pack loader). */
export function validateAuth(a: unknown): string[] {
  if (a === undefined) return [];
  if (!a || typeof a !== "object" || Array.isArray(a)) return ["auth must be an object"];
  const x = a as Record<string, unknown>;
  const f = FIELDS[String(x.type)];
  if (!f) return [`auth.type must be one of ${Object.keys(FIELDS).join(", ")}`];
  const errs: string[] = [];
  for (const k of f.required) if (typeof x[k] !== "string" || !x[k]) errs.push(`auth.${k} required (string)`);
  for (const k of f.optional) if (x[k] !== undefined && typeof x[k] !== "string") errs.push(`auth.${k} must be a string`);
  for (const k of Object.keys(x)) if (k !== "type" && !f.required.includes(k) && !f.optional.includes(k)) errs.push(`auth.${k} is not a field of ${x.type}`);
  if (x.client_auth !== undefined && x.client_auth !== "post" && x.client_auth !== "basic") errs.push("auth.client_auth must be post or basic");
  return errs;
}

/** application/x-www-form-urlencoded from a flat object. Arrays repeat the key; null/undefined fields are omitted. */
export function formEncode(body: unknown): string {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("form body must be an object");
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(body)) {
    for (const item of Array.isArray(v) ? v : [v]) {
      if (item === undefined || item === null) continue;
      if (typeof item === "object") throw new Error(`form body field "${k}" must be a string, number or boolean (or an array of them)`);
      p.append(k, String(item));
    }
  }
  return p.toString();
}

/** OAuth2 tokens, per credential, in memory only. Concurrent callers share one in-flight fetch. */
export class TokenCache {
  private m = new Map<string, { token: string; exp: number } | Promise<{ token: string; exp: number }>>();
  now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }
  static key(parts: string[]): string { return createHash("sha256").update(parts.join("\0")).digest("hex"); }
  async get(key: string, fetch: () => Promise<{ token: string; expires_in_s: number }>): Promise<string> {
    const hit = this.m.get(key);
    if (hit && !(hit instanceof Promise) && hit.exp > this.now()) return hit.token;
    if (hit instanceof Promise) return (await hit).token;
    const p = fetch().then((r) => {
      // Refresh 60 s early (or at half-life for short tokens) so a token never expires mid-request.
      const v = { token: r.token, exp: this.now() + Math.max(0, r.expires_in_s - Math.min(60, r.expires_in_s / 2)) * 1000 };
      this.m.set(key, v); return v;
    }, (e) => { this.m.delete(key); throw e; });
    this.m.set(key, p);
    return (await p).token;
  }
  invalidate(key: string) { this.m.delete(key); }
}

/** Parse a token endpoint reply. */
export function tokenFrom(body: unknown): { token: string; expires_in_s: number } {
  const b = body as { access_token?: unknown; expires_in?: unknown; token_type?: unknown };
  if (!b || typeof b.access_token !== "string" || !b.access_token) throw new Error("oauth2_token_failed: no access_token in the reply");
  if (b.token_type !== undefined && String(b.token_type).toLowerCase() !== "bearer") throw new Error(`oauth2_token_failed: token_type ${String(b.token_type)} is not bearer`);
  const n = Number(b.expires_in ?? 3600);
  return { token: b.access_token, expires_in_s: Number.isFinite(n) && n > 0 ? Math.min(n, 86_400) : 3600 };
}

/** The token request for a resolved oauth2 auth block. */
export function tokenRequest(a: OAuth2Auth): { headers: Record<string, string>; body: string } {
  const f: Record<string, string> = { grant_type: "client_credentials" };
  if (a.scope) f.scope = a.scope;
  if (a.audience) f.audience = a.audience;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (a.client_auth === "basic") headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(a.client_id)}:${encodeURIComponent(a.client_secret)}`).toString("base64")}`;
  else { f.client_id = a.client_id; f.client_secret = a.client_secret; }
  return { headers, body: new URLSearchParams(f).toString() };
}

const awsEncode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const sha256hex = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const hmac = (k: string | Buffer, s: string) => createHmac("sha256", k).update(s).digest();

/**
 * AWS Signature Version 4. Returns the headers to ADD (authorization, x-amz-date, maybe x-amz-security-token and
 * x-amz-content-sha256); signs host, x-amz-* and content-type. `body` must be the exact bytes that will be sent.
 */
export function sigv4(req: { method: string; url: string; headers: Record<string, string>; body?: string }, a: SigV4Auth, now: number): Record<string, string> {
  const u = new URL(req.url);
  const amzDate = new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256hex(req.body ?? "");
  const add: Record<string, string> = { "x-amz-date": amzDate };
  if (a.session_token) add["x-amz-security-token"] = a.session_token;
  if (a.service === "s3") add["x-amz-content-sha256"] = payloadHash;
  const all: Record<string, string> = { host: u.host };
  for (const [k, v] of Object.entries({ ...req.headers, ...add })) {
    const lk = k.toLowerCase();
    if (lk === "content-type" || lk.startsWith("x-amz-")) all[lk] = String(v).trim().replace(/\s+/g, " ");
  }
  const names = Object.keys(all).sort();
  // Non-S3 services want each path segment encoded again (the URL is already percent-encoded once); S3 signs the path as sent.
  const path = a.service === "s3" ? (u.pathname || "/") : (u.pathname || "/").split("/").map((seg) => awsEncode(decodeURIComponent(seg))).join("/");
  const query = [...u.searchParams].map(([k, v]) => [awsEncode(k), awsEncode(v)] as const).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [req.method.toUpperCase(), path, query, names.map((n) => `${n}:${all[n]}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${a.region}/${a.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${a.secret_access_key}`, day), a.region), a.service), "aws4_request");
  const sig = createHmac("sha256", key).update(toSign).digest("hex");
  return { ...add, authorization: `AWS4-HMAC-SHA256 Credential=${a.access_key_id}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}` };
}

/** RFC 2822 date as Duo expects it ("Tue, 21 Aug 2012 17:29:18 -0000"). */
export function rfc2822(now: number): string { return new Date(now).toUTCString().replace(/GMT$/, "-0000"); }

/**
 * Duo-style HMAC signing (Admin/Auth API "v2" canonicalization). Params come from the query (GET/DELETE) or from a
 * form-urlencoded body (POST/PUT), sorted by key and RFC 3986-encoded. Returns the headers to add (date, authorization).
 */
export function duoSign(req: { method: string; url: string; body?: string }, a: DuoAuth, now: number): Record<string, string> {
  const u = new URL(req.url);
  const m = req.method.toUpperCase();
  const params = m === "GET" || m === "DELETE" || m === "HEAD" ? [...u.searchParams] : [...new URLSearchParams(req.body ?? "")];
  const canonParams = params.map(([k, v]) => [awsEncode(k), awsEncode(v)] as const).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const date = rfc2822(now);
  const canon = [date, m, u.host.toLowerCase(), u.pathname, canonParams].join("\n");
  const sig = createHmac("sha1", a.secret_key).update(canon).digest("hex");
  return { date, authorization: `Basic ${Buffer.from(`${a.integration_key}:${sig}`).toString("base64")}` };
}
