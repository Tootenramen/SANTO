// Event text quoted into a chat message must not ping a channel or hide a link's address (packs' request, 2026-11-28).
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";
import { ESCAPES, escapeFields } from "./escape.ts";
import { validatePack } from "./packs.ts";
import { evalExpr } from "../engine/expr.ts";

const HOSTILE = "<!channel> <https://evil.example|the case> @here [the case](https://evil.example) a&b";

test("slack: its three control characters, so no mention or labelled link can be built", () => {
  assert.equal(ESCAPES.slack(HOSTILE), "&lt;!channel&gt; &lt;https://evil.example|the case&gt; @here [the case](https://evil.example) a&amp;b");
});

test("any: every mention and link token is broken, and addresses and bare URLs are left exactly as they were", () => {
  assert.equal(ESCAPES.any(HOSTILE), "\u2039!channel\u203a \u2039https://evil.example|the case\u203a @\u200bhere [the case]\u200b(https://evil.example) a&b");
  assert.equal(ESCAPES.any("[x][r]\n  [r]: https://evil.example\n(@all) <users/all>"), "[x]\u200b[r]\n  [r]\u200b: https://evil.example\n(@\u200ball) \u2039users/all\u203a");
  for (const [from, to] of [["-@channel", "-@\u200bchannel"], ["fyi.@here.", "fyi.@\u200bhere."], ["x@ALL!", "x@\u200bALL!"], ["_@everyone", "_@\u200beveryone"]]) assert.equal(ESCAPES.any(from!), to, from);
  for (const same of ["bob@all.example.com", "ops@here-systems.test", "root@allan01", "a@channel9"]) assert.equal(ESCAPES.any(same), same);
  const ioc = "o'brien.x+1@evil.example https://evil.example/a?b=1&c=[2] C:\\Users\\a [ERROR] at x: y";
  assert.equal(ESCAPES.any(ioc), ioc);
  assert.equal(evalExpr("chat_safe(event.t)", { scope: { event: { t: "@channel" } }, refs: new Set(), secretsOk: false }), "@\u200bchannel");
});

test("a field the pack does not name is untouched, and a misspelled declaration does not load", () => {
  assert.deepEqual(escapeFields({ text: "<a>", channel: "<b>", blocks: ["<c>", { d: "<e>", n: 1 }] }, { text: "slack", blocks: "slack" }),
    { text: "&lt;a&gt;", channel: "<b>", blocks: ["&lt;c&gt;", { d: "&lt;e&gt;", n: 1 }] });
  const pack = (escape: unknown) => ({ id: "p", name: "P", version: "1", egress_hosts: ["chat.example.com"], actions: { say: { input_schema: { type: "object", properties: { text: { type: "string" } } }, http: { url: "https://chat.example.com/x" }, escape } } });
  assert.deepEqual(validatePack(pack({ text: "slack" })), []);
  assert.match(validatePack(pack({ txt: "slack" })).join(), /escape\.txt is not a field of input_schema/);
  assert.match(validatePack(pack({ text: "Slack" })).join(), /escape\.text must be one of slack, any/);
  assert.match(validatePack(pack({ text: "toString" })).join(), /escape\.text must be one of/);
  assert.match(validatePack(pack(["text"])).join(), /escape must be an object/);
});

test("on the wire: what the event put in a message is escaped, what the author wrote is sent as written", async () => {
  const sent: unknown[] = [];
  const mock = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { sent.push(JSON.parse(body)); res.end("{}"); });
  });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "chat.json"), JSON.stringify({ id: "chat", name: "chat", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    say: { input_schema: { type: "object", required: ["text"], properties: { text: { type: "string" }, channel: { type: "string" } } }, escape: { text: "slack" },
      http: { method: "POST", url: `${mock.url}/say`, body: { text: "{{ input.text }}", channel: "{{ input.channel }}" } } },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "quoted", type: "action", action: "chat.say", input: { text: "<!here> new app {{ event.body.name }} on {{ event.body.host }}", channel: "{{ event.body.room }}" } },
      { id: "only", type: "action", action: "chat.say", input: { text: "{{ event.body.name }}" } },
      { id: "keep", type: "set", vars: { all: { text: "{{ event.body.name }}" } } },
      { id: "whole", type: "action", action: "chat.say", input: "{{ vars.all }}" },
      { id: "each", type: "foreach", items: "{{ event.body.list }}", do: { type: "action", action: "chat.say", input: { text: "- {{ item }}" } } },
    ] }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ name: "<!channel>", host: "a&b", room: "<#x>", list: ["<y>"] })), authReason: "t", source: "t" });
    await app.engine.idle();
    assert.equal(app.db.prepare("SELECT status FROM runs").get()!.status, "succeeded", String(app.db.prepare("SELECT error FROM runs").get()!.error));
    assert.deepEqual(sent, [
      { text: "<!here> new app &lt;!channel&gt; on a&amp;b", channel: "<#x>" },
      { text: "&lt;!channel&gt;" }, { text: "&lt;!channel&gt;" }, { text: "- &lt;y&gt;" },
    ]);
  } finally { await mock.close(); }
});

test("chat escape: an IPv6 address with a port is left as it was", () => {
  const url = "see http://[::1]:8080/a and [fd00::2]:443";
  assert.equal(ESCAPES.any(url), url);
});

test("jira, gitlab and servicenow: each one's live syntax is broken and indicators are left as they were", () => {
  const live = {
    jira: [/\[/, /\{/, /![^\s!=][^!\r\n]*!/],
    gitlab: [/(^|\n)[ \t]*\/(close|assign|label)\b/, /(^|\s)@all\b/],
    servicenow: [/\[\s*\/?\s*code\b/i],
  } as const;
  const hostile = "[reset here|https://evil.example] [~admin] {color:white}x{color} !https://evil.example/pixel.png!\n/close\n  /assign @all\r\n/label ~x [code]<a href=x>y</a>[/code] [ CODE ]";
  for (const [format, rules] of Object.entries(live)) {
    const f = ESCAPES[format as keyof typeof live], out = f(hostile);
    for (const rule of rules) { assert.match(hostile, rule, `${format}: the probe must hold ${rule}`); assert.doesNotMatch(out, rule, format); }
    assert.equal(f(out), out, `${format}: a second pass changes nothing`);
    const plain = "Alert! user bob!=alice ran /usr/bin/curl http://10.0.0.1/#!/x at 12:00 (ERROR) o'brien@evil.example\n/etc/passwd\n//server/share";
    assert.equal(f(plain), plain, format);
    const started = Date.now();
    for (const unit of ["\n ", " ", "!a", "[ ", "\n/a", "/"]) f(unit.repeat(200_000));
    assert.ok(Date.now() - started < 3000, `${format}: ${Date.now() - started} ms`);
  }
  assert.equal(ESCAPES.gitlab("/close"), "\u200b/close", "a value's own start may be a line's start");
});
