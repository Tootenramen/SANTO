// A long event value must not stop a page or a ticket, and must never be cut where a cut changes what is acted on.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";
import { clipText } from "./clip.ts";
import { validatePack } from "./packs.ts";
import { ESCAPES } from "./escape.ts";

const text = (maxLength: number, more: object = {}) => ({ type: "string" as const, maxLength, ...more });
const action = (maxLength: number) => ({ clip: ["title"], input_schema: { type: "object" as const, properties: { title: text(maxLength), id: text(5) } } });

test("only the named field is cut, to exactly its limit, and a second cut changes nothing", () => {
  const once = clipText({ title: "abcdefghij", id: "123456789" }, action(6));
  assert.deepEqual(once, { input: { title: "abcde…", id: "123456789" }, clipped: ["title"] });
  assert.deepEqual(clipText(once.input, action(6)), { input: once.input, clipped: [] });
  for (const same of [{ title: "abcdef" }, { title: 7 }, {}, "abcdefghij", null, ["abcdefghij"]]) assert.deepEqual(clipText(same, action(6)), { input: same, clipped: [] });
});

test("a cut never leaves half a character, or a word that pings everyone", () => {
  assert.equal((clipText({ title: "abc\u{1F600}xyz" }, action(5)).input as { title: string }).title, "abc…");
  // Escaped text leaves "x@channel.example" alone because a domain follows. A sender who pads it chooses where the cut lands.
  for (const word of ["all", "channel", "here", "everyone", "CHANNEL"]) for (const after of ["", ".", "-"]) {
    const sent = ESCAPES.any(`pad x@${word}.example.com and more text`);
    const max = `pad x@${word}${after}`.length + 1;
    const out = (clipText({ title: sent }, action(max)).input as { title: string }).title;
    assert.ok(out.length <= max && ESCAPES.any(out) === out, `${word}${after}: ${JSON.stringify(out)}`);
  }
});

test("a pack cannot ask for a cut where it would change what is named", () => {
  const pack = (clip: unknown) => ({ id: "p", name: "P", version: "1", egress_hosts: ["api.example.com"], actions: { say: { clip, http: { url: "https://api.example.com/x/{{ input.ticket }}" },
    input_schema: { type: "object", properties: { title: text(100), ticket: text(100), mail: text(100, { format: "email" }), level: text(10, { enum: ["a"] }), free: { type: "string" }, n: { type: "number" } } } } } });
  assert.deepEqual(validatePack(pack(["title"])), []);
  for (const [clip, why] of [[["nope"], /not a field/], [["free"], /maxLength/], [["n"], /maxLength/], [["mail"], /format or fixed values/], [["level"], /format or fixed values/],
    [["ticket"], /part of the web address/], ["title", /must be a list/], [["toString"], /not a field/]] as const) assert.match(validatePack(pack(clip)).join(), why);
});

test("on the wire: a long value is sent cut, the approval shows what will be sent, and a long id is still refused", async () => {
  const sent: { title: string }[] = [];
  const mock = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { sent.push(JSON.parse(body)); res.end("{}"); });
  });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "page.json"), JSON.stringify({ id: "page", name: "page", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    send: { clip: ["title"], input_schema: { type: "object", required: ["title"], properties: { title: text(20), key: text(8) } },
      http: { method: "POST", url: `${mock.url}/page`, body: { title: "{{ input.title }}", key: "{{ input.key }}" } } },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "page?" },
      { id: "page", type: "action", action: "page.send", input: { title: "Alert: {{ event.body.file }}" } },
      { id: "keyed", type: "action", action: "page.send", input: { title: "x", key: "{{ event.body.file }}" } },
    ] }).errors, []);
    const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ file: "a/".repeat(200) })), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const approval = app.db.prepare("SELECT id, preview_json FROM approvals").get() as { id: string; preview_json: string };
    assert.ok(approval.preview_json.includes("Alert: a/a/a/a/a/a/…") && !approval.preview_json.includes("a/".repeat(20)), approval.preview_json);
    app.engine.decide(approval.id, "approved", "alice");
    await app.engine.idle();
    assert.deepEqual(sent.map((s) => s.title), ["Alert: a/a/a/a/a/a/…"]);
    const step = app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='page'").get(rid) as { input_json: string };
    assert.deepEqual(JSON.parse(step.input_json).clipped, ["title"], "the record says what was cut");
    assert.match((app.db.prepare("SELECT error FROM runs WHERE id=?").get(rid) as { error: string }).error, /keyed: input_invalid: input\.key: longer than 8/);
  } finally { await mock.close(); }
});
