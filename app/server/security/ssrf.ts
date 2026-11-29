// Outbound HTTP for workflow steps. Every hop (the first request and each redirect) is checked before it connects:
//   * scheme http/https only, no credentials in the URL, no https -> http downgrade on redirect;
//   * the host must match the egress allowlist when one is given (deny by default: an empty list allows nothing);
//   * IP literals (v4 and bracketed v6) are classified directly, because Node never calls `lookup` for them;
//   * hostnames are resolved by a custom lookup AT CONNECT TIME and every resolved address is classified, so the
//     address that is checked is the address that is dialled (no DNS-rebinding window). No pooled sockets: every
//     connection goes through that check;
//   * a cross-origin redirect drops every caller header except a benign few (secrets live in headers) and refuses to
//     re-send a request body; redirects, idle time, total time and response size are capped.
import { lookup as dnsLookup } from "node:dns";
import type { LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const BLOCKED = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) BLOCKED.addSubnet(a, p, "ipv4");
// Azure's platform endpoint: inside public address space, but it answers only a cloud VM, from the platform underneath it.
BLOCKED.addAddress("168.63.129.16", "ipv4");
// IPv4-mapped (::ffff:a.b.c.d, either spelling) is matched against the IPv4 rules by BlockList itself.
for (const [a, p] of [["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32], ["2001:db8::", 32],
  ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const) BLOCKED.addSubnet(a, p, "ipv6");

/** True for anything that is not a public unicast address. Accepts bracketed and zone-scoped v6. Non-IPs are refused. */
export function isPrivateAddress(ip: string): boolean {
  const x = ip.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (net.isIPv4(x)) return BLOCKED.check(x, "ipv4");
  if (net.isIPv6(x)) return BLOCKED.check(x, "ipv6");
  return true;
}

const METADATA = new net.BlockList();
// IPv4: link-local (cloud instance metadata, 169.254.169.254, lives there), then the platform or metadata address of Azure,
// Alibaba Cloud and Oracle Cloud. Single addresses: their neighbours (100.64/10 holds Tailscale) stay usable.
for (const [a, p] of [["169.254.0.0", 16], ["168.63.129.16", 32], ["100.100.100.200", 32], ["192.0.0.192", 32]] as const) {
  METADATA.addSubnet(a, p, "ipv4"); // BlockList applies this to the IPv4-mapped spelling too
  // The same address written as IPv6: both NAT64 prefixes (in their /96 form), IPv4-compatible, and 6to4.
  for (const prefix of ["64:ff9b::", "64:ff9b:1::", "::"]) METADATA.addSubnet(`${prefix}${a}`, 96 + p, "ipv6");
  const [w, x, y, z] = a.split(".").map((n) => Number(n).toString(16).padStart(2, "0"));
  METADATA.addSubnet(`2002:${w}${x}:${y}${z}::`, 16 + p, "ipv6");
}
METADATA.addSubnet("fe80::", 10, "ipv6");
METADATA.addAddress("fd00:ec2::254", "ipv6"); // AWS IMDS over IPv6
METADATA.addAddress("fd20:ce::254", "ipv6"); // Google Cloud metadata over IPv6
/** Link-local and cloud-metadata addresses. Refused even when a caller opts into private ranges (allowPrivate): a self-hosted
 *  model on loopback or a LAN is legitimate, a redirect or DNS answer pointing at the instance credentials never is. */
export function isMetadataAddress(ip: string): boolean {
  const x = ip.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (net.isIPv4(x)) return METADATA.check(x, "ipv4");
  if (net.isIPv6(x)) return METADATA.check(x, "ipv6");
  return false;
}

export class SsrfError extends Error {
  host: string;
  code: string;
  constructor(code: string, message: string, host = "") { super(message); this.code = code; this.host = host; }
}

// ---- egress allowlist ------------------------------------------------------------------------------------------
// Pattern grammar: `host`, `*.host` (subdomains only, never the apex), each optionally `:port` or `:*`.
// No port means the scheme's default port only. Hosts compare lowercased, punycoded and without a trailing dot.
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const PATTERN_RE = new RegExp(`^(\\*\\.)?(${LABEL}(?:\\.${LABEL})*|\\[[0-9a-f:.]+\\])(?::(\\*|[0-9]{1,5}))?$`);
const MAX_PATTERNS = 100;

/** The pattern's host as a URL would normalize it, or null when it does not parse or is not already in that form
 *  (e.g. "0x7f.1" or "2130706433" are IPv4 aliases; "009007199254740993" does not parse at all). */
function canonicalHost(h: string): string | null {
  try { const n = new URL(`http://${h}`).hostname; return n === h ? n : null; } catch { return null; }
}

export function validateHostPatterns(list: unknown): string[] {
  if (!Array.isArray(list)) return ["egress.allow must be an array of host patterns"];
  const errs: string[] = [];
  if (list.length > MAX_PATTERNS) errs.push(`egress.allow: at most ${MAX_PATTERNS} entries`);
  list.forEach((p, i) => {
    const m = typeof p === "string" ? PATTERN_RE.exec(p.toLowerCase()) : null;
    if (!m) { errs.push(`egress.allow[${i}] is not a host pattern (host, *.host, host:port, host:*)`); return; }
    if (canonicalHost(m[2]!) === null) { errs.push(`egress.allow[${i}] host is not in canonical form (an IP alias, a bad IPv6, or unparseable)`); return; }
    if (m[3] && m[3] !== "*" && (Number(m[3]) < 1 || Number(m[3]) > 65535)) errs.push(`egress.allow[${i}] port out of range`);
    if (m[1] && (m[2]!.startsWith("[") || net.isIPv4(m[2]!))) errs.push(`egress.allow[${i}] wildcard cannot apply to an IP`);
    if (m[1] && !m[2]!.includes(".")) errs.push(`egress.allow[${i}] wildcard needs a registrable domain (*.example.com, not *.com)`);
  });
  return errs;
}

function normHost(h: string): string { return h.toLowerCase().replace(/\.$/, ""); }
function effectivePort(u: URL): string { return u.port || (u.protocol === "https:" ? "443" : "80"); }

/** Does the URL's host and port match one of the patterns? Invalid patterns never match. */
export function hostAllowed(u: URL, patterns: readonly string[]): boolean {
  const host = normHost(u.hostname), port = effectivePort(u);
  for (const raw of patterns) {
    const m = PATTERN_RE.exec(String(raw).toLowerCase());
    if (!m) continue;
    const canon = canonicalHost(m[2]!); // only canonical patterns match, so no alias can widen the list
    if (canon === null) continue;
    const want = normHost(canon);
    const portOk = m[3] === "*" || (m[3] ? m[3] === port : port === (u.protocol === "https:" ? "443" : "80"));
    const hostOk = m[1] ? host.endsWith(`.${want}`) : host === want;
    if (hostOk && portOk) return true;
  }
  return false;
}

// ---- fetch -----------------------------------------------------------------------------------------------------
export type Resolver = (host: string, cb: (err: Error | null, addrs: LookupAddress[]) => void) => void;
export type FetchOpts = {
  method?: string; headers?: Record<string, string>; body?: string | Buffer;
  timeoutMs?: number; totalTimeoutMs?: number; maxBytes?: number; maxRedirects?: number; allowPrivate?: boolean;
  /** Egress allowlist. undefined = no host restriction (private ranges are still blocked); [] = nothing allowed. */
  allowHosts?: readonly string[];
  /** DNS seam for tests (rebinding simulations). Defaults to the system resolver. */
  resolver?: Resolver;
};
export type FetchResult = { status: number; headers: Record<string, string>; body: Buffer; truncated: boolean };

const CROSS_ORIGIN_SAFE_HEADERS = new Set(["accept", "accept-language", "user-agent", "content-type"]);
const systemResolver: Resolver = (host, cb) => dnsLookup(host, { all: true }, (err, addrs) => cb(err, addrs ?? []));

/** Throws SsrfError if this hop may not be attempted. Exported so callers can pre-check a URL before any work. */
export function checkUrl(u: URL, o: Pick<FetchOpts, "allowPrivate" | "allowHosts"> = {}): void {
  const host = normHost(u.hostname);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new SsrfError("scheme", `protocol ${u.protocol} not allowed`, host);
  if (u.username || u.password) throw new SsrfError("credentials", "credentials in URL not allowed", host);
  if (o.allowHosts && !hostAllowed(u, o.allowHosts)) throw new SsrfError("not_allowlisted", `egress to ${host}:${effectivePort(u)} is not on the allowlist`, host);
  const literal = host.replace(/^\[|\]$/g, "");
  if (!o.allowPrivate && net.isIP(literal) && isPrivateAddress(literal)) throw new SsrfError("private_address", `blocked address ${literal}`, host);
}

/** The hop-level guard used by safeFetch: checkUrl plus the always-on metadata rule for IP literals (hostnames are caught at connect time).
 *  Kept out of checkUrl so a caller's allowPrivate pre-check (engine) does not pre-empt the real policy's error code. */
function checkHop(u: URL, o: Pick<FetchOpts, "allowPrivate" | "allowHosts">): void {
  checkUrl(u, o);
  const literal = normHost(u.hostname).replace(/^\[|\]$/g, "");
  if (net.isIP(literal) && isMetadataAddress(literal)) throw new SsrfError("metadata_address", `blocked metadata/link-local address ${literal}`, normHost(u.hostname));
}

function once(u: URL, o: FetchOpts, method: string, headers: Record<string, string>, body: string | Buffer | undefined, deadline: number): Promise<FetchResult & { location?: string }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const resolver = o.resolver ?? systemResolver;
    const lookup = (host: string, opts: unknown, cb: (...a: unknown[]) => void) => {
      resolver(host, (err, addrs) => {
        if (err) return cb(err);
        if (!addrs.length) return cb(new SsrfError("dns", `no address for ${host}`, host));
        if (!o.allowPrivate) {
          const bad = addrs.find((a) => isPrivateAddress(a.address));
          if (bad) return cb(new SsrfError("private_address", `blocked address ${bad.address} for ${host}`, host));
        }
        const meta = addrs.find((a) => isMetadataAddress(a.address)); // reached only with allowPrivate: never link-local/metadata
        if (meta) return cb(new SsrfError("metadata_address", `blocked metadata/link-local address ${meta.address} for ${host}`, host));
        const first = addrs[0]!;
        (opts as { all?: boolean }).all ? cb(null, addrs) : cb(null, first.address, first.family);
      });
    };
    let settled = false, timedOut = false;
    const fail = (e: Error) => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } };
    const req = mod.request(u, { method, headers, lookup: lookup as never, agent: false, timeout: o.timeoutMs ?? 10000 }, (res) => {
      const chunks: Buffer[] = [];
      let n = 0, truncated = false;
      const cap = o.maxBytes ?? 1_000_000;
      res.on("data", (c: Buffer) => {
        if (n + c.length > cap) { truncated = true; chunks.push(c.subarray(0, Math.max(0, cap - n))); n = cap; res.destroy(); return; }
        chunks.push(c); n += c.length;
      });
      const done = () => {
        if (timedOut) return fail(new Error("timeout")); // never hand back a silently partial body
        if (settled) return;
        settled = true; clearTimeout(timer);
        resolve({
          status: res.statusCode ?? 0, truncated, body: Buffer.concat(chunks), location: res.headers.location,
          headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v ?? "")])),
        });
      };
      res.on("end", done);
      res.on("close", done);
      res.on("error", fail);
    });
    const timer = setTimeout(() => { timedOut = true; req.destroy(new Error("timeout")); }, Math.max(0, deadline - Date.now()));
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", fail);
    if (body) req.write(body);
    req.end();
  });
}

export async function safeFetch(url: string, o: FetchOpts = {}): Promise<FetchResult> {
  let u = new URL(url);
  let method = (o.method ?? "GET").toUpperCase();
  let headers: Record<string, string> = { ...(o.headers ?? {}) };
  let body = o.body;
  const deadline = Date.now() + (o.totalTimeoutMs ?? 30_000);
  for (let hop = 0; ; hop++) {
    checkHop(u, o);
    const r = await once(u, o, method, headers, body, deadline);
    if (!(r.status >= 300 && r.status < 400 && r.location)) return r;
    if (hop >= (o.maxRedirects ?? 3)) throw new SsrfError("redirects", "too many redirects", normHost(u.hostname));
    const next = new URL(r.location, u);
    if (u.protocol === "https:" && next.protocol === "http:") throw new SsrfError("downgrade", "redirect from https to http refused", normHost(next.hostname));
    // 303 always, and 301/302 for POST, become a bodiless GET (as browsers and the fetch spec do).
    if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === "POST")) {
      if (method !== "HEAD") method = "GET";
      body = undefined;
      headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^content-(type|length)$/i.test(k)));
    }
    if (next.origin !== u.origin) {
      if (body !== undefined) throw new SsrfError("cross_origin_body", `cross-origin redirect to ${normHost(next.hostname)} would re-send the request body`, normHost(next.hostname));
      headers = Object.fromEntries(Object.entries(headers).filter(([k]) => CROSS_ORIGIN_SAFE_HEADERS.has(k.toLowerCase())));
    }
    u = next;
  }
}
