// Admin API fuzz (quality lane). Every route in the security lane's permission matrix (server/security/admin_routes.test.ts)
// is called as the bootstrap admin with seeded hostile JSON bodies and query strings. CONTRACT per response:
//   - no 5xx;
//   - no JavaScript runtime error leaks into the reply (TypeError-style text = an input path nobody validated);
//   - no stack trace and no data-dir path in the reply.
// After the run: the server still answers, the audit chain verifies, and Object.prototype is untouched.
//   node --disable-warning=ExperimentalWarning qa/fuzz/admin.ts [--n 40] [--seed 1]
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

const root = join(import.meta.dirname, "..", "..");
/** Routes are read from the security lane's matrix, so a new route is fuzzed the day it is pinned there. */
export function routes(): { method: string; path: string }[] {
  const src = readFileSync(join(root, "server", "security", "admin_routes.test.ts"), "utf8");
  const all = [...src.matchAll(/"(GET|POST|PATCH|PUT|DELETE) (\/api\/[^"\s]*)"\s*:/g)].map((m) => ({ method: m[1]!, path: m[2]! }));
  // /api/stream is an endless SSE response; POST /api/users would retire the bootstrap token mid-run (covered by authz tests).
  return all.filter((r) => r.path !== "/api/stream" && !(r.method === "POST" && r.path === "/api/users"));
}

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)]! };
}
type R = ReturnType<typeof rng>;

const KEYS = ["name", "id", "title", "steps", "trigger", "hook", "type", "workflow", "input", "body", "value", "role", "password", "kid", "grace_s",
  "redact_paths", "dedup_path", "enabled", "status", "severity", "decision", "note", "rows", "key", "fields", "events", "limit", "egress", "secrets",
  "auth", "url", "schedule", "cron", "assignee", "comment", "permissions", "expires_in", "__proto__", "constructor", "prototype"];
const STRINGS = ["", " ", "a", "x".repeat(5000), "{{ secret.x }}", "{{ steps }}", "../../etc/passwd", "<script>alert(1)</script>", "\u0000", "😀",
  "null", "true", "1e309", "-1", "hk_1", "wf-1", "run_ab", "evt_ab", "*", "%", "'; DROP TABLE audit; --", "admin", "http://169.254.169.254/"];

export function value(r: R, depth = 0): unknown {
  const k = r.int(depth > 3 ? 5 : 9);
  switch (k) {
    case 0: return null;
    case 1: return r.pick([true, false]);
    case 2: return r.pick([0, -1, 1.5, 2 ** 53 + 1, 1e308, -1e308, 86400, 604801]);
    case 3: case 4: return r.pick(STRINGS);
    case 5: case 6: { const o: Record<string, unknown> = {}; for (let i = r.int(5); i > 0; i--) Object.defineProperty(o, r.pick(KEYS), { value: value(r, depth + 1), enumerable: true, configurable: true, writable: true }); return o; }
    default: return Array.from({ length: r.int(4) }, () => value(r, depth + 1));
  }
}
function body(r: R): string {
  const k = r.int(10);
  if (k === 0) return JSON.stringify(value(r));
  if (k === 1) return r.pick(["{", "[]", "\"x\"", "123", "{\"a\":", "{}".repeat(3)]);
  if (k === 2) return "[".repeat(5000) + "]".repeat(5000);
  const o: Record<string, unknown> = {};
  for (let i = 1 + r.int(6); i > 0; i--) Object.defineProperty(o, r.pick(KEYS), { value: value(r), enumerable: true, configurable: true, writable: true });
  return JSON.stringify(o);
}
const QUERIES = ["", "?limit=-1", "?limit=1e9", "?limit=abc", "?q=%00", "?status=__proto__", "?format=csv", "?since=not-a-date", "?hook=hk_1&limit=0"];

/** Text that only a crashed or unvalidated code path produces. */
const LEAK = /TypeError|ReferenceError|RangeError|SyntaxError: (?!Unexpected token|Unexpected end|Expected)|Cannot read propert|is not a function|is not iterable|undefined is not|Maximum call stack|SQLITE_|\n\s+at \S+ \(/;

export type Finding = { route: string; status: number; reply: string; body: string };

export async function fuzzAdmin(o: { n: number; seed: number }): Promise<{ requests: number; findings: Finding[]; after: { health: number; audit: unknown; proto: boolean } }> {
  const BOOT = "fuzz-boot-token-0000000000";
  const app = makeApp({ dbPath: ":memory:" });
  const s = await startAdmin(app, BOOT);
  // The data dir lives under the OS temp dir (tests/helpers.ts); a reply naming it leaks the install layout.
  const dirs = [tmpdir(), JSON.stringify(tmpdir()).slice(1, -1)];
  const hook = app.createHook({ name: "fuzz" });
  const real = (p: string) => p.replace("hk_1", hook.id);
  const findings: Finding[] = [];
  let requests = 0;
  const r = rng(o.seed);
  try {
    for (const rt of routes()) for (let i = 0; i < o.n; i++) {
      const path = (i % 2 ? real(rt.path) : rt.path) + r.pick(QUERIES);
      const b = rt.method === "GET" ? undefined : body(r);
      const res = await fetch(`${s.url}${path}`, { method: rt.method, headers: { authorization: `Bearer ${BOOT}`, "content-type": "application/json" }, body: b });
      const text = await res.text();
      requests++;
      // The audit routes echo stored entries, which quote earlier refusals: judge them on status only.
      const echoes = rt.path.startsWith("/api/audit");
      if (res.status >= 500 || (!echoes && (LEAK.test(text) || dirs.some((d) => text.includes(d)))))
        findings.push({ route: `${rt.method} ${rt.path}`, status: res.status, reply: text.slice(0, 300), body: (b ?? "").slice(0, 200) });
    }
    const health = (await fetch(`${s.url}/api/health`, { headers: { authorization: `Bearer ${BOOT}` } })).status;
    const audit = await (await fetch(`${s.url}/api/audit/verify`, { headers: { authorization: `Bearer ${BOOT}` } })).json();
    const proto = ["polluted", "role", "admin", "name", "value"].some((k) => Object.hasOwn(Object.prototype, k));
    return { requests, findings, after: { health, audit, proto } };
  } finally { await s.close(); }
}

if (import.meta.main) {
  const arg = (k: string, d: number) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
  const res = await fuzzAdmin({ n: arg("--n", 40), seed: arg("--seed", 1) });
  const byRoute = new Map<string, Finding[]>();
  for (const f of res.findings) byRoute.set(`${f.route} -> ${f.status} ${f.reply.slice(0, 120)}`, [...(byRoute.get(`${f.route} -> ${f.status} ${f.reply.slice(0, 120)}`) ?? []), f]);
  console.log(`requests ${res.requests}, findings ${res.findings.length} (${byRoute.size} distinct), after: ${JSON.stringify(res.after)}`);
  for (const [k, v] of byRoute) console.log(`  x${v.length} ${k}\n      e.g. body ${v[0]!.body.slice(0, 160)}`);
  process.exitCode = res.findings.length || res.after.health !== 200 || res.after.proto ? 1 : 0;
}
