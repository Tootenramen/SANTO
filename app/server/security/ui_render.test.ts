// SEC-16 (THREAT_MODEL A3): hostile data must render inert in the operator console. Two layers keep it that way and this
// file pins both, hermetically: (1) the console never turns a string into markup (no HTML sinks, no dynamic URLs, in the
// source AND the committed bundle that is actually served); (2) the admin origin's CSP forbids inline and injected script
// even if layer 1 slips, and no admin response echoes stored bytes under a sender-chosen content type.
// The browser proof (real Edge, hostile events through every view) is server/security/xss_e2e.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const FILES = [...readdirSync(join(ROOT, "web", "src")).filter((f) => f.endsWith(".js")).sort().map((f) => `web/src/${f}`), "web/ui.js"];

const SINKS: [string, RegExp][] = [
  ["innerHTML", /\.innerHTML\b/], ["outerHTML", /\.outerHTML\b/], ["insertAdjacentHTML", /insertAdjacentHTML/],
  ["document.write", /document\.write(ln)?\s*\(/], ["eval", /(^|[^.\w$])eval\s*\(/], ["new Function", /new\s+Function\s*\(/],
  ["string timer", /set(Timeout|Interval)\s*\(\s*["'`]/], ["srcdoc", /srcdoc/], ["createContextualFragment", /createContextualFragment/],
  ["DOMParser", /DOMParser/], ["setHTML", /\.setHTML(Unsafe)?\s*\(/], ["inline handler attribute", /setAttribute\(\s*["'`]on/i],
  ["javascript: URL", /javascript:/i], ["document.domain", /document\.domain/],
];

test("ui render: no HTML sink in the console source or the served bundle", () => {
  assert.ok(FILES.length >= 10, `found ${FILES.length} files`);
  const hits: string[] = [];
  for (const f of FILES) {
    read(f).split("\n").forEach((line, i) => { for (const [name, re] of SINKS) if (re.test(line)) hits.push(`${f}:${i + 1} ${name}`); });
  }
  assert.deepEqual(hits, [], "render server data with h()/text nodes, never as markup");
});

test("ui render: every link and resource URL in the console starts with a literal (no data-driven href/src/action)", () => {
  const bad: string[] = [];
  for (const f of FILES) {
    const src = read(f);
    // `action` is a URL only on a form element; as an object key (a step's pack action) it is data, not a navigation.
    const formAction = [...src.matchAll(/h\("form",\s*\{[^}]*?\baction\s*:\s*([^,})]+)/g)].map((x) => ["action", x[1]!] as const);
    const attrs = [...src.matchAll(/\b(href|src|formaction|xlink:href)\s*:\s*([^,})]+)/g)].map((x) => [x[1]!, x[2]!] as const);
    for (const [name, value] of [...attrs, ...formAction]) {
      const v = value.trim();
      // The one non-literal href: a blob: URL this file minted itself from fetched bytes (download of an authed export).
      if (v === "url" && /const url = URL\.createObjectURL\(/.test(src)) continue;
      // Allowed: a value that STARTS with a string literal ("#/runs/" + id can never become a scheme), and that literal is not
      // itself a scheme or an off-site URL. A bare variable or call is data-driven and refused.
      if (!/^["'`]/.test(v) || /^["'`]\s*(javascript:|vbscript:|data:|blob:|https?:|\/\/)/i.test(v)) bad.push(`${f}: ${name}:${v.slice(0, 60)}`);
    }
  }
  assert.deepEqual(bad, [], "a URL attribute built from server data can carry javascript: or an off-site target");
});

test("ui render: no admin response sends stored bytes under a sender-chosen content type", () => {
  const src = read("server/http/admin.ts");
  const types = [...src.matchAll(/"content-type":\s*([^,}]+)/g)].map((m) => m[1]!.trim());
  assert.ok(types.length >= 5, `found ${types.length} content types`);
  // `type` comes from the static FILES table (index.html / ui.js / ui.css); everything else is a literal.
  assert.deepEqual(types.filter((t) => t !== "type" && !/^"[a-z]+\/[a-z0-9.+-]+(; charset=utf-8)?"$/.test(t)), []);
  assert.doesNotMatch(src, /"content-type":\s*"text\/html/, "only index.html (from FILES) is ever HTML");
});

test("ui render: the admin origin's CSP and sniffing headers are exactly the strict set", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "tok-ui");
  try {
    const csp = (h: Headers) => Object.fromEntries((h.get("content-security-policy") ?? "").split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ")]));
    const want = {
      "default-src": "'none'", "script-src": "'self'", "style-src": "'self'", "connect-src": "'self'", "img-src": "'self' data:",
      "media-src": "'self'", // the console's own brand video (/brand/jewel.mp4, exact path, same origin)
      "font-src": "'self'", "base-uri": "'none'", "frame-ancestors": "'none'", "form-action": "'none'",
    };
    const page = await fetch(`${admin.url}/`);
    assert.equal(page.status, 200);
    assert.deepEqual(csp(page.headers), want, "no 'unsafe-inline', no 'unsafe-eval', no remote origin, not frameable");
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    const js = await fetch(`${admin.url}/ui.js`);
    assert.match(js.headers.get("content-type") ?? "", /^text\/javascript/);
    assert.equal(js.headers.get("x-content-type-options"), "nosniff");
    const api = await fetch(`${admin.url}/api/health`, { headers: { authorization: "Bearer tok-ui" } });
    assert.match(api.headers.get("content-type") ?? "", /^application\/json/, "API answers can never be sniffed as a page");
    assert.equal(api.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(csp(api.headers), want);
    // the page loads only same-origin script, no inline script block
    const html = await page.text();
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=["']\/)[^>]*>/i, "inline <script> would need 'unsafe-inline'");
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "inline event handler attribute");
  } finally { await admin.close(); }
});

// The public end-user task page (PAR-9, server/hooks/taskpage.ts) is served on the INGRESS port to people outside the console.
const TASKPAGE = "server/hooks/taskpage.ts";
test("ui render: the public task page script has no HTML sink and sets only allowlisted attribute names", () => {
  const src = read(TASKPAGE);
  const js = /const JS = `([\s\S]*?)`;/.exec(src)?.[1];
  assert.ok(js && js.length > 500, "found the page script");
  const hits = js.split("\n").flatMap((line, i) => SINKS.filter(([, re]) => re.test(line)).map(([n]) => `${TASKPAGE} JS:${i + 1} ${n}`));
  assert.deepEqual(hits, []);
  assert.match(js, /e\.textContent=String\(txt\)/, "text goes in as text");
  const ALLOWED = new Set(["type", "class", "role", "novalidate", "id", "step", "for", "value", "maxlength", "aria-hidden"]);
  const names = [...js.matchAll(/el\("[a-z]+",\{([^}]*)\}/g)].flatMap((m) => [...m[1]!.matchAll(/(?:^|,)\s*"?([a-z-]+)"?\s*:/g)].map((k) => k[1]!));
  assert.ok(names.length >= 10, `found ${names.length} attributes`);
  assert.deepEqual([...new Set(names)].filter((n) => !ALLOWED.has(n)), [], "a new attribute name (href, src, on*, style...) needs a security review");
});

test("ui render: the public task page and its script are served with the strict headers, exactly", async () => {
  const { startIngress } = await import("../../tests/helpers.ts");
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const want = { "default-src": "'none'", "script-src": "'self'", "style-src": "'self'", "connect-src": "'self'", "img-src": "'none'",
      "form-action": "'none'", "frame-ancestors": "'none'", "base-uri": "'none'" };
    const csp = (h: Headers) => Object.fromEntries((h.get("content-security-policy") ?? "").split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(" ")]));
    for (const [path, type] of [["/task/tsk_0123456789abcdef", /^text\/html/], ["/task/app.js", /^text\/javascript/]] as const) {
      const r = await fetch(ing.url + path);
      assert.equal(r.status, 200, path);
      assert.match(r.headers.get("content-type") ?? "", type, path);
      assert.deepEqual(csp(r.headers), want, path);
      for (const [k, v] of [["x-content-type-options", "nosniff"], ["x-frame-options", "DENY"], ["referrer-policy", "no-referrer"], ["cache-control", "no-store"]])
        assert.equal(r.headers.get(k), v, `${path} ${k}`);
      if (path.endsWith("abcdef")) {
        const html = await r.text();
        assert.doesNotMatch(html, /<script(?![^>]*\bsrc=["']\/)[^>]*>/i, "no inline script");
        assert.doesNotMatch(html, /tsk_0123456789abcdef/, "the shell is data-free (the id is read from the address bar)");
      }
    }
  } finally { await ing.close(); }
});
