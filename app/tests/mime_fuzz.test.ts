import test from "node:test";
import assert from "node:assert/strict";
import { parseEmail, decodeWords, MIME_LIMITS } from "../server/hooks/mime.ts";
import { rng } from "../qa/fuzz/admin.ts";

// Fuzz of the PAR-8 MIME parser (untrusted mail from the internet). CONTRACT: parseEmail never throws, never pollutes
// Object.prototype, takes < 1 s per message even for hostile shapes (deep nesting, part floods, huge headers, broken
// encodings), and respects MIME_LIMITS (text/html length).
const SLOW_MS = 1000;
type R = ReturnType<typeof rng>;
const pick = (r: R) => <T>(a: T[]) => a[r.int(a.length)]!;

function header(r: R): string {
  const p = pick(r);
  return p([
    `Subject: ${p(["=?UTF-8?B?" + Buffer.from("héllo").toString("base64") + "?=", "=?utf-8?Q?a=3Db?=", "=?x?B?!!!?=", "=?UTF-8?B?", "=?=?=?", "\u0000"])}`,
    `From: ${p(["a@b.example", "\"x\" <y@z.example>", "<>", "=?UTF-8?Q?=E2=80?= <q@r>", "@"])}`,
    `Content-Type: ${p(["text/plain", "text/html; charset=iso-8859-1", "multipart/mixed; boundary=B", "multipart/alternative; boundary=\"\"", "multipart/mixed", "message/rfc822", "application/octet-stream; name=x.exe"])}`,
    `Content-Transfer-Encoding: ${p(["base64", "quoted-printable", "7bit", "x-uuencode", "BASE64"])}`,
    `Content-Disposition: attachment; filename=${p(["a.pdf", "\"../../etc/passwd\"", "=?UTF-8?B?w6k=?=", "", "\"" + "x".repeat(5000) + "\""])}`,
    `X-Long: ${"y".repeat(r.int(80_000))}`,
    `__proto__: polluted`, `constructor: x`, ` folded continuation`, `NoColonHere`,
  ]);
}

function message(r: R, depth = 0): string {
  const heads = Array.from({ length: 1 + r.int(5) }, () => header(r));
  const k = r.int(depth > 10 ? 3 : 6);
  if (k === 0) return heads.join("\r\n") + "\r\n\r\n" + "=".repeat(r.int(50)) + "=ZZ=\r\n" + "A".repeat(r.int(2000));
  if (k === 1) return heads.join("\n") + "\n\n" + Buffer.from("x".repeat(r.int(3000))).toString("base64").replace(/(.{7})/g, "$1\r\n!");
  if (k === 2) return heads.join("\r\n"); // no body separator at all
  // multipart: maybe nested deeply, maybe a flood of parts, maybe no closing boundary
  const b = r.int(4) ? `b${depth}` : "";
  // a flood (k 3) is 300 leaf parts; otherwise 1-4 parts that may nest (depth-capped so the generator itself stays small)
  const parts = k === 3 ? Array.from({ length: 300 }, () => "Content-Type: text/plain\r\n\r\nhi")
    : Array.from({ length: 1 + r.int(3) }, () => (r.int(3) && depth < 12 ? message(r, depth + 1) : "Content-Type: text/plain\r\n\r\nhi"));
  return `Content-Type: multipart/mixed; boundary="${b}"\r\n${heads.join("\r\n")}\r\n\r\npreamble\r\n` + parts.map((p) => `--${b}\r\n${p}\r\n`).join("") + (r.int(2) ? `--${b}--\r\n` : "");
}

test("mime fuzz: hostile messages never throw, stay fast, respect MIME_LIMITS, never pollute the prototype", { timeout: 120_000 }, () => {
  const r = rng(31);
  const bad: string[] = [];
  for (let i = 0; i < 300; i++) {
    const raw = Buffer.from(message(r), "latin1");
    const t = Date.now();
    try {
      const e = parseEmail(raw);
      const ms = Date.now() - t;
      if (ms > SLOW_MS) bad.push(`#${i} slow ${ms} ms (${raw.length} bytes)`);
      const len = (s: unknown) => (typeof s === "string" ? s.length : 0);
      const ex = e as unknown as { text?: unknown; html?: unknown };
      if (len(ex.text) > MIME_LIMITS.textChars || len(ex.html) > MIME_LIMITS.textChars) bad.push(`#${i} text/html over MIME_LIMITS.textChars`);
      JSON.stringify(e); // the event body must serialize
    } catch (err) { bad.push(`#${i} threw ${(err as Error).message.slice(0, 120)}`); }
  }
  // pathological nesting far beyond MIME_LIMITS.depth, and one part flood far beyond MIME_LIMITS.parts
  const deep = Array.from({ length: 5000 }, (_, d) => `Content-Type: multipart/mixed; boundary="d${d}"\r\n\r\n--d${d}\r\n`).join("") + "Content-Type: text/plain\r\n\r\nx";
  const flood = `Content-Type: multipart/mixed; boundary="f"\r\n\r\n` + "--f\r\nContent-Type: text/plain\r\n\r\nx\r\n".repeat(50_000) + "--f--";
  for (const [name, raw] of [["deep", deep], ["flood", flood]] as const) {
    const t = Date.now();
    try { parseEmail(Buffer.from(raw)); } catch (err) { bad.push(`${name} threw ${(err as Error).message.slice(0, 120)}`); }
    if (Date.now() - t > SLOW_MS * 3) bad.push(`${name} slow ${Date.now() - t} ms`);
  }
  for (const w of ["=?UTF-8?B?" + "A".repeat(100_000) + "?=", "=?".repeat(50_000), "=?UTF-8?Q?" + "=ZZ".repeat(10_000) + "?="]) {
    const t = Date.now();
    try { decodeWords(w); } catch (err) { bad.push(`decodeWords threw ${(err as Error).message.slice(0, 80)}`); }
    if (Date.now() - t > SLOW_MS) bad.push(`decodeWords slow ${Date.now() - t} ms`);
  }
  assert.deepEqual(bad, []);
  assert.equal(Object.hasOwn(Object.prototype, "polluted") || Object.hasOwn(Object.prototype, "x"), false);
});

// CORE-16 (b), found by security's mime fuzz target (ac07085): splitting a To/Cc list is quadratic. The shapes above never
// generated long address lists, so this test pins it explicitly; fixed by core in fe7dbf2 (CORE-17).
test("mime: a 64 KB To header of 64k commas parses in under 1 s (CORE-16 b)", { timeout: 60_000 }, () => {
  const to = ",".repeat(64_000); // security measured 3.4 s at 64k commas (16k: 0.19 s, under the bar)
  const raw = Buffer.from(`From: a@b.example\r\nTo: ${to}\r\nSubject: s\r\n\r\nbody`);
  const t = Date.now();
  parseEmail(raw);
  assert.ok(Date.now() - t < SLOW_MS, `took ${Date.now() - t} ms`);
});
