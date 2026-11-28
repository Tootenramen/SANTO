// The server names an event with no title "Event <id>". The console never presents that as the sender's words or as a headline.
//   node --disable-warning=ExperimentalWarning --test web/untitled_event.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { answerFor } from "../server/answer.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "22_briefing.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const ownTitle"), to = src.indexOf("const scoreLine");
const { ownTitle, rowName } = vm.runInNewContext(`${src.slice(from, to)}\n({ ownTitle, rowName })`, { hookName: (id: string) => (id === "hk_1" ? "Acme EDR" : id) }) as {
  ownTitle: (t: string, id: string) => string | null; rowName: (i: { title: string; event_id: string; hook: string }) => string };

test("the server's own filler for an untitled event is recognised, and a real title is kept", () => {
  const ev = { id: "evt_ab12", hook: "hk_1", method: "POST", content_type: "application/json", received_at: 0, headers: {}, query: {}, body: { host: "x" }, raw_sha256: "" };
  const untitled = answerFor(ev, Buffer.from(JSON.stringify(ev.body))).title;
  assert.equal(untitled, "Event evt_ab12", "the filler this console recognises is still what the server writes");
  assert.equal(ownTitle(untitled, ev.id), null);
  assert.equal(rowName({ title: untitled, event_id: ev.id, hook: ev.hook }), "Untitled event from Acme EDR");
  assert.equal(rowName({ title: "Event evt_other", event_id: ev.id, hook: ev.hook }), "Event evt_other", "a sender's title that only looks alike is theirs");
});
