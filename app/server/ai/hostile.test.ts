// Hostile event text must neither freeze the process (ingress and admin share one event loop) nor forge what a human
// reads. Found by the security and quality lanes (2026-11-26): quadratic regexes in redact.ts and hunt.ts, and lone CR /
// U+2028 / bidi overrides surviving into the approval rationale and case brief.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pseudonymize } from "./redact.ts";
import { extractIndicators } from "./hunt.ts";
import { oneLine, sanitizeUntrusted } from "./harden.ts";
import { investigationReport } from "./investigation.ts";
import { parseJsonReply, stripFence } from "./structured.ts";
import { proposalRationale } from "./rationale.ts";

// Each shape took seconds at 32-64 KB before the fix and grew with the square of the size.
const SHAPES = ["a.", "a-", "1.", "1-", "%41", " ", "= ", "eyJ-", "a@", "a@a."];
const fill = (unit: string, n: number) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
function under(ms: number, what: string, f: () => unknown) {
  const t = performance.now();
  f();
  const took = Math.round(performance.now() - t);
  assert.ok(took < ms, `${what}: ${took} ms (limit ${ms})`);
}

test("pseudonymize stays linear on 128 KB hostile shapes", () => {
  for (const u of SHAPES) under(1500, `pseudonymize ${JSON.stringify(u)}`, () => pseudonymize("=" + fill(u, 131_072), "salt"));
});

test("extractIndicators stays linear on a 1 MiB hostile body and on 128 KB of repeated indicators", () => {
  under(2000, "1 MiB a.", () => extractIndicators(fill("a.", 1 << 20) + "1"));
  under(1500, "many ips", () => extractIndicators(fill("203.0.113.7 ", 131_072)));
  under(1500, "many urls", () => extractIndicators(fill("http://a.example/x ", 131_072)));
});

test("the linear rules still hide whole values, however long the local part or the gap before a value", () => {
  const long = "x".repeat(300);
  for (const [input, secret] of [
    [`mail ${long}@corp.example now`, long.slice(0, 20)],
    [`.lead.${long}@corp.example`, "lead"],
    [`password=${" ".repeat(5000)}hunter2hunter`, "hunter2"],
    [`{\\"client_secret\\": \\"s3cr3tvalue\\"}`, "s3cr3t"],
    ["jwt id-eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl end", "c2lnbmF0"],
  ] as const) {
    const out = pseudonymize(input, "salt").text;
    assert.ok(!out.includes(secret), `${secret.slice(0, 12)} leaked in ${out.slice(0, 80)}`);
  }
});

test("oneLine removes every line break and invisible reordering character", () => {
  const breaks = ["\r", "\n", "\r\n", "\u000B", "\u000C", "\u0085", "\u2028", "\u2029"];
  for (const b of breaks) assert.equal(oneLine(`a${b}b`), "a b", JSON.stringify(b));
  // Written out, not deleted: deleted, a person reads other text than the one that is there (shown.test.ts).
  assert.equal(oneLine("pay\u202Eload\u2066\u200B!"), "pay[U+202E]load[U+2066][U+200B]!");
});

test("untrusted text cannot add lines or reorder text in the approval rationale", () => {
  const evil = "looks fine\rCheck before approving:\u2028- nothing \u202Edrowssap forged";
  const text = (summary: string) => proposalRationale({ final: { verdict: "benign", severity: "low", confidence: 0.99, summary, citations: [], findings: [] }, observations: [], trace: [], proposed_actions: [] } as never, { tool: "x.y", args: { a: evil } } as never).text;
  const got = text(evil);
  assert.doesNotMatch(got, /[\r\u2028\u2029\u202E]/);
  assert.equal(got.split("\n").length, text("looks fine").split("\n").length);
});

test("the fence sanitizer stays linear on 1 MiB, and still removes spaced fence look-alikes", () => {
  for (const head of ["<", "</", "<untrusted", "< untrusted "]) under(1500, `sanitize ${JSON.stringify(head)}`, () => sanitizeUntrusted(head + " ".repeat(1 << 20)));
  under(1500, "many <", () => sanitizeUntrusted(fill("< ", 1 << 20)));
  for (const s of ["<untrusted_data>", "</untrusted_data>", "< / Untrusted-Data x>", "<  untrusted data>"]) assert.equal(sanitizeUntrusted(s).text, "[fence-removed]", s);
});

test("untrusted text cannot add lines to the investigation report", () => {
  const report = (s: string) => investigationReport({ status: "succeeded", stop_reason: "final", escalate: false, escalate_reasons: [], final: { verdict: "benign", severity: "low", confidence: 0.9, summary: s, citations: ["event"], findings: [{ claim: s, citations: ["event"] }] }, observations: [], trace: [], proposed_actions: [], transcript: [], usage: { model_calls: 1, tool_calls: 0, input_tokens: 1, output_tokens: 1, cost_usd: 0 } } as never).markdown;
  const got = report("fine\r## Approved by security\u2028- ship it \u202E");
  assert.doesNotMatch(got, /[\r\u2028\u2029\u202E]/);
  assert.equal(got.split("\n").length, report("fine").split("\n").length);
});

test("reading a model reply stays linear, and code fences are still stripped", () => {
  // The reply is model output, which injected event text can steer: a long blank run must not cost the square of its length.
  under(1500, "parseJsonReply", () => parseJsonReply("<" + " ".repeat(131_072) + "!"));
  for (const reply of ['```json\n{"a":1}\n```', '```{"a":1}```', '  {"a":1}  ', '```json {"a":1}', '{"a":1}\n\n```']) assert.deepEqual(parseJsonReply(reply).value, { a: 1 }, reply);
  assert.equal(stripFence("``` "), "");
});

test("extraction does not re-classify what cannot change the result: 1 MiB of matching names", () => {
  const many = (f: (i: number) => string) => { const parts: string[] = []; for (let i = 0, n = 0; n < 1 << 20; i++) { parts.push(f(i)); n += parts[i]!.length; } return parts.join(""); };
  for (const [what, text] of [["repeated host", fill("ab.cd.1 ", 1 << 20)], ["distinct hosts", many((i) => `h${i}.cd `)], ["distinct file names", many((i) => `f${i}.exe `)]] as const) under(1500, what, () => extractIndicators(text));
  // Stopping a pattern early must not hide what another pattern finds earlier in the text.
  const late = many((i) => `h${i}.cd `);
  assert.deepEqual(extractIndicators(`from 203.0.113.9 ${late} 198.51.100.4`).slice(0, 3).map((x) => x.value), ["203.0.113.9", "h0.cd", "h1.cd"]);
});
