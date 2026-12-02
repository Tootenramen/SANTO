// Text a person approves from must show what is there. A character drawn as nothing is written as [U+....], never
// deleted: deleted, the role "ad<zero width space>min" read as "admin" on a card that said the action runs with exactly
// the arguments shown. What a model is given is still stripped (harden.ts, injection.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import { oneLine } from "./harden.ts";
import { proposalRationale } from "./rationale.ts";
import { caseBrief } from "./brief.ts";

const c = (...codes: number[]) => String.fromCodePoint(...codes);
const ZWSP = c(0x200b), ZWNJ = c(0x200c), ZWJ = c(0x200d);

test("a hidden character is written out on a line a person reads", () => {
  assert.deepEqual([
    oneLine(`ad${ZWSP}min`), oneLine(`ad${c(0xad)}min`), oneLine(`10.0.0.${ZWJ}5`), oneLine(`admin${c(0xfe0f)}`),
    oneLine(`pay${c(0x202e)}load${c(0x2066)}${ZWSP}!`), oneLine(`ok${c(0xe0041, 0xe0042)}`), oneLine(`a${ZWSP}\r\nb`),
    oneLine(`x${ZWSP.repeat(20)}y`),
  ], [
    "ad[U+200B]min", "ad[U+00AD]min", "10.0.0.[U+200D]5", "admin[U+FE0F]",
    "pay[U+202E]load[U+2066][U+200B]!", "ok[U+E0041][U+E0042]", "a[U+200B] b",
    "x[20 characters that cannot be seen]y",
  ]);
});

test("joiners and selectors that are part of real text are left alone, and a text with nothing to see stays empty", () => {
  const family = c(0x1f468, 0x200d, 0x1f469), warning = c(0x26a0, 0xfe0f), persian = `${c(0x645, 0x6cc)}${ZWNJ}${c(0x62e, 0x648)}`;
  for (const s of [family, `disk ${warning} full`, persian, "plain text, nothing hidden: 10.0.0.5"]) assert.equal(oneLine(s), s);
  // A long run of them after a symbol is not text.
  assert.equal(oneLine(`${c(0x26a0)}${c(0xfe0f).repeat(12)}`), `${c(0x26a0)}[12 characters that cannot be seen]`);
  // titleOf and others fall back on an empty line: a title of nothing visible is still no title.
  for (const s of ["", ZWSP, `${ZWSP} ${c(0xfeff)}\n`, "   "]) assert.equal(oneLine(s).trim(), "", JSON.stringify(s));
  // The same joiner is left inside an emoji and written out beside a letter, in one line.
  assert.equal(oneLine(`${family} x${ZWJ}`), `${family} x[U+200D]`);
});

test("marking hidden characters stays linear on 1 MiB", () => {
  for (const [name, s] of [["joiners alone", ZWJ.repeat(1 << 20)], ["joiners then a letter", ` ${ZWJ.repeat(1 << 20)} a`], ["every other one", `a${ZWSP}`.repeat(1 << 19)], ["emoji", c(0x1f468, 0x200d).repeat(1 << 18)]] as const) {
    const t = performance.now();
    oneLine(s);
    assert.ok(performance.now() - t < 2500, `${name}: ${Math.round(performance.now() - t)} ms`);
  }
});

test("a run longer than any body does not overflow the stack", () => {
  // 9 million is more than a 10 MiB body can carry; the first form of the pattern threw here.
  const said = oneLine(`a${ZWJ.repeat(9_000_000)}`);
  assert.ok(said.startsWith("a[4096 characters that cannot be seen]"), said.slice(0, 60));
});

const rationale = (args: Record<string, unknown>) => {
  const action = { tool: "iam.grant_role", args };
  return proposalRationale({ final: { verdict: "suspicious", severity: "medium", confidence: 0.9, summary: "s", citations: ["event"], findings: [] }, observations: [{ id: "obs-1", tool: "t", args: {}, result: {} }], trace: [], proposed_actions: [action] } as never, action as never);
};

test("the approval rationale shows a hidden character in a proposed argument", () => {
  const x = rationale({ user: "ana@example.com", role: `ad${ZWSP}min` });
  assert.equal(x.action, `iam.grant\\_role {"user":"ana@example.com","role":"ad\\[U+200B\\]min"}`);
  assert.ok(x.text.startsWith(`Approve: ${x.action}\n`), x.text);
});

test("the approval rationale says when an argument mixes letters that look alike", () => {
  const look = (v: string) => rationale({ user: "ana@example.com", role: v }).caution.filter((q) => q.includes("look like"));
  const said = ["role holds letters from another alphabet, or full-width ones, mixed with Latin letters: they can look like other letters, so check it letter by letter"];
  assert.deepEqual(look(`${c(0x430)}dmin`), said);
  assert.deepEqual(look(`adm${c(0x3b9)}n`), said);
  assert.deepEqual(look(c(0xff41, 0xff44, 0xff4d, 0xff49, 0xff4e)), said);
  // A word wholly in one alphabet, accented Latin and a unit are ordinary.
  for (const v of ["admin", `Jos${c(0xe9)}`, c(0x43f, 0x440, 0x438, 0x432, 0x435, 0x442), `reader ${c(0x43f, 0x440, 0x438)}`, `5 ${c(0x3bc)}s`]) assert.deepEqual(look(v), [], v);
});

test("a long argument does not push the others off the approval rationale", () => {
  const x = rationale({ note: "x".repeat(500), role: "owner", user: "ana@example.com" });
  assert.equal(x.action, `iam.grant\\_role {"note":"${"x".repeat(199)}... (302 more characters),"role":"owner","user":"ana@example.com"}`);
  const said = ["not shown whole here: note. Read the whole value in the request listed with this approval before you approve"];
  assert.deepEqual(x.caution.filter((q) => q.includes("not shown whole")), said);
  assert.ok(x.text.endsWith("AI output is untrusted; the action runs with the whole arguments, and not all of them fit above."), x.text.slice(-200));
  // Short ones read as they always have.
  const short = rationale({ user: "ana@example.com", days: 3, all: true });
  assert.equal(short.action, `iam.grant\\_role {"user":"ana@example.com","days":3,"all":true}`);
  assert.deepEqual(short.caution.filter((q) => q.includes("not shown whole")), []);
  assert.ok(short.text.endsWith("AI output is untrusted; the action runs with exactly the arguments shown."));
});

test("the case brief shows a hidden character in what a person was asked", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "Grant role {{ event.body.role }}?" }] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ role: `ad${ZWSP}min` })), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const b = caseBrief(app.db, app.cases.create({ title: `Role ad${ZWSP}min`, severity: "high", run_id: run }), Date.now());
    assert.ok(!("error" in b));
    assert.ok(b.waiting_on_humans.join("\n").includes("Grant role ad\\[U+200B\\]min?"), b.waiting_on_humans.join("\n"));
    assert.ok(b.markdown.includes("Role ad\\[U+200B\\]min"), b.markdown);
  } finally { app.db.close(); }
});
