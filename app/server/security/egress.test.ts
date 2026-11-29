// SEC-2 egress tests (security lane). Hermetic: loopback servers on port 0 and an injected resolver; nothing leaves the machine.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { isPrivateAddress, isMetadataAddress, safeFetch, SsrfError, hostAllowed, validateHostPatterns, checkUrl } from "./ssrf.ts";
import type { Resolver } from "./ssrf.ts";

test("egress: private and reserved address classification, including IPv6 spellings of v4-private space", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1",
    "[::1]", "::ffff:7f00:1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "::7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::1",
    "2001:0:4136:e378::1", "fe80::1%eth0", "fec0::1", "ff02::1", "100::1", "2001:db8::1", "198.18.0.1", "255.255.255.255", "240.0.0.1", "192.0.2.1", "not-an-ip"])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "[2001:4860:4860::8888]", "100.128.0.1", "192.0.3.1"])
    assert.equal(isPrivateAddress(ip), false, ip);
});

type Hit = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
function recorder(host: string, handler: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_q, r) => r.end("ok")) {
  const hits: Hit[] = [];
  return new Promise<{ url: string; port: number; hits: Hit[]; close: () => Promise<void> }>((resolve) => {
    const s = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => { hits.push({ method: req.method!, url: req.url!, headers: req.headers, body }); handler(req, res); });
    });
    s.listen(0, host, () => {
      const port = (s.address() as AddressInfo).port;
      const h = host.includes(":") ? `[${host}]` : host;
      resolve({ url: `http://${h}:${port}`, port, hits, close: () => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }) });
    });
  });
}
async function code(p: Promise<unknown>): Promise<string> {
  try { await p; return "resolved"; } catch (e) { return e instanceof SsrfError ? e.code : `other:${(e as Error).message}`; }
}

test("egress: bracketed IPv6 and v4-mapped literals never reach loopback (regression: [::1] bypass)", async () => {
  const s = await recorder("::1");
  try {
    assert.equal(await code(safeFetch(`http://[::1]:${s.port}/`)), "private_address");
    assert.equal(await code(safeFetch(`http://[::ffff:127.0.0.1]:${s.port}/`)), "private_address");
    assert.equal(await code(safeFetch(`http://[0:0:0:0:0:0:0:1]:${s.port}/`)), "private_address");
    assert.equal(s.hits.length, 0);
  } finally { await s.close(); }
});

test("egress: host pattern validation", () => {
  assert.deepEqual(validateHostPatterns(["api.example.com", "*.example.com", "Example.COM:8443", "hooks.slack.com:*", "203.0.113.5", "[2001:db8::1]:443"]), []);
  assert.equal(validateHostPatterns("example.com").length, 1);
  for (const bad of ["009007199254740993", "0x7f.1", "2130706433", "127.1", "[:::]", "[::1x]", "*", "*.com", "*.10.0.0.1", "http://x.com", "x.com/path", "x.com:0", "x.com:70000", "", "a..b", "-a.com", "x.com:", "user@x.com"])
    assert.equal(validateHostPatterns([bad]).length >= 1, true, bad);
  assert.equal(validateHostPatterns(Array(101).fill("a.com")).length, 1);
});

test("egress: host matching is exact, subdomain wildcards exclude the apex, ports default to the scheme", () => {
  const P = ["api.example.com", "*.slack.com", "mock.test:8080", "any.test:*", "[2001:db8::1]"];
  const yes = ["https://api.example.com/x", "http://api.example.com/", "https://API.Example.com./", "https://hooks.slack.com/a", "https://a.b.slack.com/",
    "http://mock.test:8080/", "http://any.test:1/", "https://any.test/", "http://[2001:db8::1]/"];
  const no = ["https://api.example.com:8443/", "https://example.com/", "https://api.example.com.evil.com/", "https://evilapi.example.com/",
    "https://slack.com/", "https://slack.com.evil.io/", "https://evilslack.com/", "http://mock.test/", "http://mock.test:8081/", "http://[2001:db8::2]/"];
  for (const u of yes) assert.equal(hostAllowed(new URL(u), P), true, u);
  for (const u of no) assert.equal(hostAllowed(new URL(u), P), false, u);
  assert.equal(hostAllowed(new URL("https://api.example.com/"), []), false, "empty list allows nothing");
  assert.equal(hostAllowed(new URL("https://api.example.com/"), ["not a pattern", "*"]), false, "invalid patterns never match");
  // fuzz crasher (fuzz-corpus/hosts-*.json): a pattern the URL parser rejects used to throw out of hostAllowed
  assert.equal(hostAllowed(new URL("ftp://a.test:0/"), ["009007199254740993", "a..b", "a.test:*"]), true);
  assert.equal(hostAllowed(new URL("http://127.0.0.1/"), ["2130706433", "0x7f.1", "127.1"]), false, "IP aliases never match");
});

test("egress: allowlist never overrides the private-address block", () => {
  assert.throws(() => checkUrl(new URL("http://169.254.169.254/latest/meta-data"), { allowHosts: ["169.254.169.254"] }), (e: SsrfError) => e.code === "private_address");
  assert.throws(() => checkUrl(new URL("http://[::ffff:a9fe:a9fe]/"), { allowHosts: ["[::ffff:a9fe:a9fe]"] }), (e: SsrfError) => e.code === "private_address");
  assert.throws(() => checkUrl(new URL("http://203.0.113.9/"), { allowHosts: ["198.51.100.1"] }), (e: SsrfError) => e.code === "not_allowlisted");
});

test("egress: allowed host connects, unlisted and empty allowlists are refused before connecting", async () => {
  const s = await recorder("127.0.0.1");
  try {
    const r = await safeFetch(`${s.url}/a`, { allowPrivate: true, allowHosts: [`127.0.0.1:${s.port}`] });
    assert.equal(r.status, 200);
    assert.equal(await code(safeFetch(`${s.url}/b`, { allowPrivate: true, allowHosts: ["127.0.0.1"] })), "not_allowlisted"); // wrong port
    assert.equal(await code(safeFetch(`${s.url}/c`, { allowPrivate: true, allowHosts: [] })), "not_allowlisted");
    assert.deepEqual(s.hits.map((h) => h.url), ["/a"]);
  } finally { await s.close(); }
});

test("egress: redirect to an unlisted host is refused before it is resolved", async () => {
  const looked: string[] = [];
  const resolver: Resolver = (host, cb) => { looked.push(host); cb(null, [{ address: "127.0.0.1", family: 4 }]); };
  const s = await recorder("127.0.0.1", (req, res) => { res.writeHead(302, { location: `http://evil.test:${(req.socket.address() as AddressInfo).port}/steal` }); res.end(); });
  try {
    assert.equal(await code(safeFetch(`${s.url}/go`, { allowPrivate: true, allowHosts: [`127.0.0.1:${s.port}`], resolver })), "not_allowlisted");
    assert.deepEqual(looked, [], "evil.test was never resolved");
    assert.deepEqual(s.hits.map((h) => h.url), ["/go"]);
  } finally { await s.close(); }
});

test("egress: redirect to a metadata IP literal is refused (allowPrivate off)", async () => {
  // The first hop needs a reachable server, so a resolver maps a public-looking name to it; the
  // private-address check is what a real deployment relies on, so allowPrivate is off and the first hop
  // must itself be refused. Then prove the per-hop literal check on the redirect target directly.
  const resolver: Resolver = (_h, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]);
  assert.equal(await code(safeFetch("http://public.test/", { resolver })), "private_address");
  assert.throws(() => checkUrl(new URL("/latest", "http://169.254.169.254")), (e: SsrfError) => e.code === "private_address");
});

test("egress: cross-origin redirect strips credentials; same-origin keeps them", async () => {
  const b = await recorder("127.0.0.1");
  const a = await recorder("127.0.0.1", (req, res) => {
    if (req.url === "/same") { res.writeHead(302, { location: "/landed" }); return void res.end(); }
    if (req.url === "/cross") { res.writeHead(302, { location: `${b.url}/landed` }); return void res.end(); }
    res.end("ok");
  });
  const headers = { authorization: "Bearer SECRET-TOKEN", "x-api-key": "SECRET-KEY", cookie: "s=SECRET", accept: "application/json" };
  try {
    await safeFetch(`${a.url}/same`, { allowPrivate: true, headers });
    assert.equal(a.hits[1]!.url, "/landed");
    assert.equal(a.hits[1]!.headers.authorization, "Bearer SECRET-TOKEN");
    const r = await safeFetch(`${a.url}/cross`, { allowPrivate: true, headers });
    assert.equal(r.status, 200);
    assert.equal(b.hits.length, 1);
    const got = b.hits[0]!.headers;
    assert.deepEqual([got.authorization, got["x-api-key"], got.cookie, got.accept], [undefined, undefined, undefined, "application/json"]);
  } finally { await a.close(); await b.close(); }
});

test("egress: 307 cross-origin with a body is refused; 303 becomes a bodiless GET", async () => {
  const b = await recorder("127.0.0.1");
  const a = await recorder("127.0.0.1", (req, res) => {
    if (req.url === "/307") { res.writeHead(307, { location: `${b.url}/x` }); return void res.end(); }
    if (req.url === "/303") { res.writeHead(303, { location: `${b.url}/y` }); return void res.end(); }
    res.end("ok");
  });
  try {
    assert.equal(await code(safeFetch(`${a.url}/307`, { allowPrivate: true, method: "POST", body: '{"secret":"S"}', headers: { "content-type": "application/json" } })), "cross_origin_body");
    assert.equal(b.hits.length, 0);
    await safeFetch(`${a.url}/303`, { allowPrivate: true, method: "POST", body: '{"secret":"S"}', headers: { "content-type": "application/json" } });
    assert.deepEqual(b.hits.map((h) => [h.method, h.url, h.body, h.headers["content-type"]]), [["GET", "/y", "", undefined]]);
  } finally { await a.close(); await b.close(); }
});

test("egress: DNS rebinding - the checked address is the dialled address, resolved per connection", async () => {
  const s = await recorder("127.0.0.1");
  let n = 0;
  // Attacker DNS. A real rebind answers public then private; a hermetic test cannot dial a public address, so this
  // proves the two properties that defeat it: every connection resolves afresh (n counts), and any private address
  // in an answer, even one mixed with a public address, refuses the connection before a byte is sent.
  const rebinding: Resolver = (_h, cb) => { n++; cb(null, n === 1 ? [{ address: "127.0.0.1", family: 4 }] : [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]); };
  const target = `http://rebind.test:${s.port}/`;
  try {
    // allowPrivate off: the very first resolution is private -> refused at connect, nothing reaches the server.
    assert.equal(await code(safeFetch(target, { resolver: rebinding, allowHosts: ["rebind.test:*"] })), "private_address");
    // second connection resolves again (no cache): a mixed answer is refused too, even though one address is public.
    assert.equal(await code(safeFetch(target, { resolver: rebinding, allowHosts: ["rebind.test:*"] })), "private_address");
    assert.equal(n, 2);
    assert.equal(s.hits.length, 0);
    // Control: with private allowed (test mode), the same resolver's address is the one dialled.
    const ok = await safeFetch(target, { resolver: (_h, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]), allowPrivate: true });
    assert.equal(ok.status, 200);
    assert.equal(s.hits.length, 1);
  } finally { await s.close(); }
});

test("egress: total deadline bounds a server that never answers", async () => {
  const s = await recorder("127.0.0.1", () => { /* never respond */ });
  const t0 = Date.now();
  try {
    assert.match(await code(safeFetch(`${s.url}/`, { allowPrivate: true, totalTimeoutMs: 300 })), /timeout/);
    assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0}ms`);
  } finally { await s.close(); }
});

test("egress: allowPrivate (self-hosted model endpoints) still never reaches link-local / cloud metadata", async () => {
  for (const u of ["http://169.254.169.254/latest/meta-data/", "http://[::ffff:169.254.169.254]/", "http://[fe80::1]/", "http://[fd00:ec2::254]/"]) {
    await assert.rejects(safeFetch(u, { allowPrivate: true }), (e: unknown) => e instanceof SsrfError && e.code === "metadata_address", u);
  }
  assert.doesNotThrow(() => checkUrl(new URL("http://127.0.0.1:1234/v1"), { allowPrivate: true }));
  assert.doesNotThrow(() => checkUrl(new URL("http://192.168.1.5:11434/v1"), { allowPrivate: true }));
  // a hostname that RESOLVES to metadata is refused at connect time, allowPrivate or not
  const resolver: Resolver = (_h, cb) => cb(null, [{ address: "169.254.169.254", family: 4 }]);
  await assert.rejects(safeFetch("http://model.internal.example/v1", { allowPrivate: true, resolver }), (e: unknown) => e instanceof SsrfError && e.code === "metadata_address");
});

// Cloud platform endpoints outside link-local. The pure checks come first, so a missing rule fails before any connect is tried.
test("egress: the Azure platform address is refused although it is a public-range address", async () => {
  for (const ip of ["168.63.129.16", "::ffff:168.63.129.16", "::ffff:a83f:8110"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
    assert.equal(isMetadataAddress(ip), true, ip);
  }
  for (const ip of ["168.63.129.15", "168.63.129.17"]) assert.equal(isPrivateAddress(ip), false, ip);
  assert.throws(() => checkUrl(new URL("http://168.63.129.16/machine?comp=goalstate")), (e: unknown) => e instanceof SsrfError && e.code === "private_address");
  const resolver: Resolver = (_h, cb) => cb(null, [{ address: "168.63.129.16", family: 4 }]);
  await assert.rejects(safeFetch("http://wire.example/", { resolver }), (e: unknown) => e instanceof SsrfError && e.code === "private_address");
});

test("egress: allowPrivate does not open other clouds' metadata addresses either", async () => {
  // Azure platform, Alibaba Cloud, Oracle Cloud, and the link-local metadata address written through the NAT64 prefix.
  const refused = ["168.63.129.16", "100.100.100.200", "192.0.0.192", "64:ff9b::a9fe:a9fe"];
  for (const ip of refused) assert.equal(isMetadataAddress(ip), true, ip);
  // The rest of those ranges stays usable for a self-hosted model (100.64/10 is what Tailscale hands out).
  for (const ip of ["100.100.100.199", "100.100.100.201", "100.101.102.103", "192.0.0.191", "64:ff9b::a00:1"]) assert.equal(isMetadataAddress(ip), false, ip);
  for (const ip of refused) {
    const u = ip.includes(":") ? `http://[${ip}]/` : `http://${ip}/`;
    await assert.rejects(safeFetch(u, { allowPrivate: true }), (e: unknown) => e instanceof SsrfError && e.code === "metadata_address", u);
    const resolver: Resolver = (_h, cb) => cb(null, [{ address: ip, family: ip.includes(":") ? 6 : 4 }]);
    await assert.rejects(safeFetch("http://model.internal.example/v1", { allowPrivate: true, resolver }), (e: unknown) => e instanceof SsrfError && e.code === "metadata_address", u);
  }
});

test("egress: a metadata address written in a translated IPv6 form is metadata too, and Google's IPv6 one", async () => {
  // quality's finding (2026-11-29): both NAT64 prefixes, IPv4-compatible and 6to4 spellings of every IPv4 metadata address.
  const refused = ["64:ff9b::6464:64c8", "64:ff9b::a83f:8110", "64:ff9b::c000:c0", "64:ff9b:1::a9fe:a9fe", "64:ff9b:1::6464:64c8",
    "::a9fe:a9fe", "::a83f:8110", "2002:a9fe:a9fe::1", "2002:6464:64c8::", "2002:a83f:8110:1::2", "2002:c000:c0::", "fd20:ce::254"];
  for (const ip of refused) {
    assert.equal(isPrivateAddress(ip), true, ip);
    assert.equal(isMetadataAddress(ip), true, ip);
  }
  // The same forms of ordinary private and neighbouring addresses are not called metadata.
  for (const ip of ["::1", "64:ff9b::a00:1", "64:ff9b::6464:64c9", "64:ff9b:1::c0a8:105", "::a00:1", "2002:a00:1::1", "2002:6464:64c9::", "2002:a9ff::1", "fd20:ce::253"])
    assert.equal(isMetadataAddress(ip), false, ip);
  for (const ip of refused) {
    await assert.rejects(safeFetch(`http://[${ip}]/`, { allowPrivate: true }), (e: unknown) => e instanceof SsrfError && e.code === "metadata_address", ip);
  }
});
