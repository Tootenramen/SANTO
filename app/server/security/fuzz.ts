// SEC-6 fuzzing. Deterministic (seeded) fuzzers for the parsers that see untrusted input. Each target states its CONTRACT;
// a crash is any contract violation: a wrong exception type, a hang (> SLOW_MS for one input), prototype pollution, a 5xx
// from the listener, or a rejected webhook that stored something.
//   node --disable-warning=ExperimentalWarning server/security/fuzz.ts [--seconds 600] [--seed 1] [--target expr]
// Crashers are written to server/security/fuzz-corpus/<target>-<sha8>.json and replayed forever by fuzz.test.ts.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { evalExpr, resolve, ExprError } from "../engine/expr.ts";
import { validateWorkflow } from "../engine/engine.ts";
import { parseBody, inferShape, safeHeaders } from "../hooks/ingress.ts";
import { verify } from "./signature.ts";
import type { AuthMode } from "./signature.ts";
import { validateHostPatterns, hostAllowed, isPrivateAddress } from "./ssrf.ts";
import { parseStrict } from "../../verifier/verify-audit.ts";
import { parseEmail, MIME_LIMITS } from "../hooks/mime.ts";

export const CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), "fuzz-corpus");
export const SLOW_MS = 250;

// ---- PRNG + generators -----------------------------------------------------------------------------------------
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
  return { next, int, pick };
}
type R = ReturnType<typeof rng>;

const NASTY = ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty", "\ud800", "\udfff", "\u0000", "‮", "﻿",
  "😀", "é", "\n", "\\", '"', "'", "{{", "}}", "${", "%", "%ff", "../", "NaN", "Infinity", "-0", "1e309", "9007199254740993", "0x10", ""];
const EXPR_TOKENS = ["event", "steps", "vars", "body", "headers", "secrets", "a", "b", "x", ".", ".", "[", "]", "(", ")", ",", "==", "!=", "<", "<=",
  ">", ">=", "&&", "||", "!", "+", "-", "*", "/", "%", "and", "or", "not", "in", "true", "false", "null", "0", "1", "-1", "3.14", "1.2.3",
  "len", "lower", "upper", "str", "num", "exists", "startswith", "endswith", "default", "urlencode", '"s"', "'t'", '"\\"', '"\\u0041"', "?", ":", "|"];

function str(r: R, max = 12): string {
  let s = "";
  const n = r.int(max);
  for (let i = 0; i < n; i++) s += r.next() < 0.3 ? r.pick(NASTY) : String.fromCharCode(r.next() < 0.9 ? 32 + r.int(95) : r.int(0x10000));
  return s;
}
const PATHS = ["event.body", "event.body.s", "event.body.a", "event.headers", "steps.a.output.json.b", "steps.a.output", "vars.x", "vars", "steps", "event.body.__proto__", "event.constructor"];
const FUNCS = ["len", "lower", "upper", "str", "num", "exists", "startswith", "endswith", "default", "urlencode"];
/** Well-formed-ish expressions: function calls and comparisons over real paths (random tokens rarely build these). */
function genStructured(r: R, depth = 0): string {
  const atom = () => r.next() < 0.6 ? r.pick(PATHS) : r.pick(['"x"', "1", "true", "null", JSON.stringify(r.pick(NASTY)), "-1", "1e309"]);
  const k = r.int(depth > 2 ? 2 : 5);
  if (k === 0) return atom();
  if (k === 1) return `${r.pick(FUNCS)}(${genStructured(r, depth + 1)}${r.next() < 0.4 ? `, ${genStructured(r, depth + 1)}` : ""})`;
  if (k === 2) return `${genStructured(r, depth + 1)} ${r.pick(["==", "!=", "<", ">=", "&&", "||", "+", "in"])} ${genStructured(r, depth + 1)}`;
  if (k === 3) return `!(${genStructured(r, depth + 1)})`;
  return `${r.pick(PATHS)}[${r.next() < 0.5 ? r.int(5) : JSON.stringify(r.pick(NASTY))}]`;
}
export function genExpr(r: R): string {
  if (r.next() < 0.4) return genStructured(r);
  let s = "";
  const n = 1 + r.int(14);
  for (let i = 0; i < n; i++) s += (r.next() < 0.85 ? r.pick(EXPR_TOKENS) : r.next() < 0.5 ? JSON.stringify(str(r, 6)) : str(r, 4)) + (r.next() < 0.5 ? " " : "");
  if (r.next() < 0.05) s = "(".repeat(r.int(300)) + s;
  if (r.next() < 0.03) s = s.repeat(1 + r.int(80));
  return s;
}
export function genValue(r: R, depth = 0): unknown {
  const k = r.int(depth > 3 ? 5 : 8);
  if (k === 0) return null;
  if (k === 1) return r.next() < 0.5;
  if (k === 2) return r.pick([0, -1, 1.5, 1e308, -0, Number.MAX_SAFE_INTEGER + 2, r.int(1000)]);
  if (k === 3 || k === 4) return str(r);
  if (k === 5) return Array.from({ length: r.int(4) }, () => genValue(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = r.int(5); i > 0; i--) Object.defineProperty(o, r.next() < 0.3 ? r.pick(NASTY) : str(r, 6), { value: genValue(r, depth + 1), enumerable: true, configurable: true, writable: true });
  return o;
}

// ---- targets ---------------------------------------------------------------------------------------------------
export type Target = { name: string; gen: (r: R) => unknown; run: (input: unknown) => void | Promise<void> };
class Violation extends Error {}
const polluted = () => ({} as Record<string, unknown>).polluted !== undefined || Object.keys(Object.prototype).length > 0;
function scope(r?: R) {
  const body = r && r.next() < 0.5 ? genValue(r) : { s: "\ud800", a: [1, { b: "x" }], n: 1e308 };
  return { event: { body, headers: { "x-a": "1" } }, steps: { a: { output: { json: { b: "\ud800" } } } }, vars: { x: "1" } };
}

export const TARGETS: Target[] = [
  { name: "expr", gen: (r) => ({ src: genExpr(r), seed: r.int(1e9) }), run: (i) => {
    const { src, seed } = i as { src: string; seed: number };
    try {
      const v = evalExpr(src, { scope: scope(rng(seed)), refs: new Set(), secretsOk: true, onSecret: () => "S" });
      if (typeof v === "function") throw new Violation("expression returned a function");
    } catch (e) { if (!(e instanceof ExprError) && !(e instanceof Violation)) throw new Violation(`non-ExprError ${(e as Error)?.constructor?.name}: ${(e as Error)?.message}`); if (e instanceof Violation) throw e; }
    if (polluted()) throw new Violation("Object.prototype polluted");
  } },
  { name: "template", gen: (r) => ({ t: Array.from({ length: 1 + r.int(4) }, () => (r.next() < 0.6 ? `{{ ${genExpr(r)} }}` : str(r, 8))).join(""), seed: r.int(1e9) }), run: (i) => {
    const { t, seed } = i as { t: string; seed: number };
    try { resolve({ a: t, b: [t] }, { scope: scope(rng(seed)), refs: new Set(), secretsOk: false }); }
    catch (e) { if (!(e instanceof ExprError)) throw new Violation(`non-ExprError ${(e as Error)?.constructor?.name}: ${(e as Error)?.message}`); }
    if (polluted()) throw new Violation("Object.prototype polluted");
  } },
  { name: "workflow", gen: (r) => {
    const steps = Array.from({ length: r.int(6) }, (_, n) => ({ id: r.next() < 0.8 ? `s${n}` : str(r, 5), type: r.pick(["set", "http", "ai", "approval", "case", "log", "action", "eval", str(r, 4)]),
      ...(r.next() < 0.5 ? { when: genExpr(r) } : {}), ...(r.next() < 0.5 ? { url: r.next() < 0.5 ? `https://x.test/{{ ${genExpr(r)} }}` : genValue(r) } : {}),
      ...(r.next() < 0.3 ? { vars: genValue(r) } : {}), ...(r.next() < 0.3 ? { action: str(r, 8) } : {}), ...(r.next() < 0.3 ? { message: genValue(r) } : {}) }));
    return r.next() < 0.1 ? genValue(r) : { id: r.next() < 0.8 ? "wf" : genValue(r), name: genValue(r), trigger: r.next() < 0.8 ? { hook: "*", when: r.next() < 0.5 ? genExpr(r) : undefined } : genValue(r),
      steps: r.next() < 0.9 ? steps : genValue(r), ...(r.next() < 0.3 ? { egress: { allow: r.next() < 0.5 ? [str(r, 10), "a.test"] : genValue(r) } } : {}) };
  }, run: (i) => {
    const errs = validateWorkflow(i);
    if (!Array.isArray(errs) || errs.some((e) => typeof e !== "string")) throw new Violation("validateWorkflow must return string[]");
    if (polluted()) throw new Violation("Object.prototype polluted");
  } },
  { name: "body", gen: (r) => {
    const kinds = [() => JSON.stringify(genValue(r)), () => "{".repeat(r.int(5000)), () => `{"__proto__":{"polluted":1},"a":${JSON.stringify(genValue(r))}}`, () => str(r, 200),
      () => Array.from({ length: r.int(3000) }, (_, n) => `"k${n}":${n}`).join(",").replace(/^/, "{").replace(/$/, "}"), () => `a=1&__proto__[polluted]=1&${str(r, 20)}`, () => "[".repeat(r.int(3000)) + "]".repeat(r.int(3000))];
    return { ct: r.pick(["application/json", "text/plain", "application/x-www-form-urlencoded", "application/octet-stream", "", "APPLICATION/JSON; charset=utf-16", str(r, 10)]), body: r.pick(kinds)(), bin: r.next() < 0.1 };
  }, run: (i) => {
    const { ct, body, bin } = i as { ct: string; body: string; bin: boolean };
    const buf = bin ? Buffer.from(body, "latin1") : Buffer.from(body, "utf8");
    const parsed = parseBody(ct, buf);
    inferShape(parsed);
    JSON.stringify(parsed);
    if (polluted()) throw new Violation("Object.prototype polluted");
  } },
  { name: "signature", gen: (r) => ({ mode: r.pick(["santo", "github", "slack", "bearer", "none", "evil"]), secret: str(r, 8), body: str(r, 30),
    headers: Object.fromEntries(Array.from({ length: r.int(5) }, () => [r.pick(["x-santo-signature", "x-hub-signature-256", "x-slack-signature", "x-slack-request-timestamp", "authorization", str(r, 6)]),
      r.next() < 0.2 ? [str(r, 10), str(r, 10)] : r.pick([`t=${r.int(2e9)},v1=${"a".repeat(r.int(80))}`, `sha256=${str(r, 70)}`, `v0=${"0".repeat(64)}`, `Bearer ${str(r, 10)}`, String(r.int(2e9)), str(r, 40)])])) }), run: (i) => {
    const { mode, secret, body, headers } = i as { mode: AuthMode; secret: string; body: string; headers: Record<string, string | string[]> };
    const v = verify(mode, secret, Buffer.from(body), headers, 1_800_000_000_000);
    if (typeof v?.ok !== "boolean" || typeof v.reason !== "string") throw new Violation("verify must return a verdict");
    if ((mode as string) === "evil" && v.ok) throw new Violation("unknown auth mode accepted");
    safeHeaders(headers);
  } },
  { name: "hosts", gen: (r) => ({ pats: Array.from({ length: r.int(4) }, () => (r.next() < 0.5 ? str(r, 12) : r.pick(["*.a.test", "a.test:*", "[::1]", "x.test:99999", "*.", "*.*.a", "a..b", "A.TEST."]))),
    url: r.pick(["http://", "https://", "ftp://"]) + r.pick(["a.test", "b.a.test", "[::1]", "127.0.0.1", str(r, 10), "xn--n3h.test", "a.test."]) + r.pick(["", ":0", ":443", ":65535", `:${r.int(70000)}`]) + "/", ip: r.next() < 0.5 ? str(r, 20) : r.pick(["::ffff:1.2.3.4", "1.2.3", "[fe80::1%25eth0]", "0x7f.1", "::"]) }), run: (i) => {
    const { pats, url, ip } = i as { pats: unknown[]; url: string; ip: string };
    const errs = validateHostPatterns(pats);
    if (!Array.isArray(errs)) throw new Violation("validateHostPatterns must return an array");
    let u: URL | undefined;
    try { u = new URL(url); } catch { /* not a URL: nothing to match */ }
    if (u && typeof hostAllowed(u, pats as string[]) !== "boolean") throw new Violation("hostAllowed must return boolean");
    if (u && errs.length === 0 && pats.length === 0 && hostAllowed(u, [])) throw new Violation("empty allowlist allowed something");
    if (typeof isPrivateAddress(ip) !== "boolean") throw new Violation("isPrivateAddress must return boolean");
  } },
  { name: "strict-json", gen: (r) => {
    const base = JSON.stringify(genValue(r));
    const muts = [(s: string) => s, (s: string) => s.slice(0, r.int(s.length + 1)), (s: string) => s.replace("{", '{"k":1,"k":2,'), (s: string) => s + str(r, 3), (s: string) => s.replace(/"/, "\\"), (s: string) => "[".repeat(r.int(200)) + s];
    return { s: r.pick(muts)(base) };
  }, run: (i) => {
    const { s } = i as { s: string };
    let mine: unknown, theirs: unknown, mineErr = false, theirsErr = false;
    try { mine = parseStrict(s); } catch (e) { if (!(e instanceof Error)) throw new Violation("non-Error thrown"); mineErr = true; }
    try { theirs = JSON.parse(s); } catch { theirsErr = true; }
    if (!mineErr && theirsErr) throw new Violation("strict parser accepted what JSON.parse rejects");
    if (!mineErr && JSON.stringify(mine) !== JSON.stringify(theirs)) throw new Violation("strict parser disagrees with JSON.parse");
  } },
  // PAR-8: raw internet mail. Contract: never throws, bounded output (limits in MIME_LIMITS), plain JSON, fast, no pollution.
  { name: "mime", gen: (r) => {
    const hdr = () => `${r.pick(["From", "To", "Cc", "Subject", "Content-Type", "Content-Transfer-Encoding", "Content-Disposition", "Authentication-Results", "__proto__", "constructor", str(r, 6)])}: ${r.pick([
      str(r, 40), `=?${r.pick(["utf-8", "iso-8859-1", "x-evil", "utf-16", ""])}?${r.pick(["B", "Q", "x"])}?${str(r, 20)}?=`, Array.from({ length: r.int(2000) }, () => "a@b.c").join(","),
      `"${",".repeat(r.int(500))}" <x@y.z>`, `multipart/mixed; boundary="${r.pick(["b", "(.*)+", "", "--", str(r, 8)])}"`, "base64", "quoted-printable",
      `attachment; filename*=utf-8''${r.pick(["%E2%82%AC.txt", "%ZZ", str(r, 10)])}`])}`;
    const part = (d: number): string => {
      if (d > 0 && r.next() < 0.4) { const b = r.pick(["XX", "a.b", str(r, 6) || "q"]); return `Content-Type: multipart/${r.pick(["mixed", "alternative"])}; boundary="${b}"\r\n\r\n${Array.from({ length: 1 + r.int(4) }, () => `--${b}\r\n${part(d - 1)}\r\n`).join("")}--${b}--`; }
      if (d > 0 && r.next() < 0.2) return `Content-Type: message/rfc822\r\n\r\n${part(d - 1)}`;
      return `${Array.from({ length: r.int(4) }, hdr).join("\r\n")}\r\n\r\n${r.pick([str(r, 200), Buffer.from(str(r, 100)).toString("base64"), "=E2=82=AC=\r\n=ZZ", "<a href='https://x.test/a'>x</a>", "\u0000\uffff"])}`;
    };
    const kinds = [() => `${Array.from({ length: r.int(8) }, hdr).join(r.pick(["\r\n", "\n", "\r\n \t"]))}\r\n${part(r.int(12))}`, () => str(r, 500),
      () => `To: ${",".repeat(r.int(60000))}\r\n\r\nx`, () => `Subject: ${"=?utf-8?B?QQ==?= ".repeat(r.int(5000))}\r\n\r\nx`, () => "Content-Type: multipart/mixed; boundary=b\r\n\r\n" + "--b\r\n".repeat(r.int(5000))];
    return { raw: r.pick(kinds)() };
  }, run: (i) => {
    const e = parseEmail(Buffer.from((i as { raw: string }).raw, "latin1"));
    if (typeof e.from !== "string" || typeof e.subject !== "string" || typeof e.text !== "string" || typeof e.html !== "string") throw new Violation("non-string field");
    if (!Array.isArray(e.to) || !Array.isArray(e.attachments) || !Array.isArray(e.urls)) throw new Violation("non-array field");
    if (e.attachments.length > MIME_LIMITS.parts || e.text.length > MIME_LIMITS.textChars || e.html.length > MIME_LIMITS.textChars || e.urls.length > 200 || e.to.length > 100) throw new Violation("output exceeds its limits");
    if (Object.keys(e.headers).length > 100 || Object.values(e.headers).some((v) => typeof v !== "string" || v.length > 2000)) throw new Violation("headers exceed their limits");
    JSON.stringify(e);
    if (polluted()) throw new Violation("Object.prototype polluted");
  } },
];

// ---- runner ----------------------------------------------------------------------------------------------------
export type Crash = { target: string; input: unknown; error: string };

export async function runOne(t: Target, input: unknown): Promise<Crash | null> {
  const t0 = performance.now();
  try { await t.run(input); } catch (e) { return { target: t.name, input, error: (e as Error)?.message ?? String(e) }; }
  const ms = performance.now() - t0;
  return ms > SLOW_MS ? { target: t.name, input, error: `slow: ${ms.toFixed(0)} ms` } : null;
}

export async function fuzz(t: Target, seed: number, opts: { iterations?: number; deadline?: number }): Promise<{ runs: number; crashes: Crash[] }> {
  const r = rng(seed);
  const crashes: Crash[] = [];
  let runs = 0;
  while ((opts.iterations === undefined || runs < opts.iterations) && (opts.deadline === undefined || Date.now() < opts.deadline)) {
    const c = await runOne(t, t.gen(r));
    runs++;
    if (c) { crashes.push(c); if (crashes.length >= 20) break; }
  }
  return { runs, crashes };
}

export function loadCorpus(): Crash[] {
  try { return readdirSync(CORPUS_DIR).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(CORPUS_DIR, f), "utf8")) as Crash); } catch { return []; }
}

export function saveCrash(c: Crash): string {
  mkdirSync(CORPUS_DIR, { recursive: true });
  const f = join(CORPUS_DIR, `${c.target}-${createHash("sha256").update(JSON.stringify(c.input)).digest("hex").slice(0, 8)}.json`);
  writeFileSync(f, JSON.stringify(c, null, 2) + "\n");
  return f;
}

if (import.meta.main) {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
  const seconds = Number(arg("--seconds", "60")), seed = Number(arg("--seed", String(Date.now() % 1e9))), only = arg("--target", "");
  const targets = TARGETS.filter((t) => !only || t.name === only);
  const per = (seconds * 1000) / targets.length;
  const report: Record<string, unknown> = { seed, seconds, started: new Date().toISOString(), targets: {} };
  for (const [n, t] of targets.entries()) {
    const res = await fuzz(t, seed + n, { deadline: Date.now() + per });
    const files = res.crashes.map(saveCrash);
    (report.targets as Record<string, unknown>)[t.name] = { runs: res.runs, crashes: res.crashes.length, files, first: res.crashes[0]?.error };
    console.log(`${t.name.padEnd(12)} runs ${String(res.runs).padStart(8)}  crashes ${res.crashes.length}${res.crashes[0] ? `  e.g. ${res.crashes[0].error.slice(0, 100)}` : ""}`);
  }
  mkdirSync(join("Saved", "fuzz"), { recursive: true });
  const out = join("Saved", "fuzz", `fuzz-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`report ${out}`);
}
