// Text from an event, quoted into a message people read, must stay text: whoever names an app, a rule or a file must not be
// able to ping a channel or hide where a link goes. Chat packs declare which fields are the message (`escape`); a template's
// own `http` step to a chat or a person wraps each quoted value in chat_safe(). What escaping does: server/packs/escape.ts.
// No live chat service was tried.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR } from "./fixture_run.ts";

const PACKS_DIR = join(DIR, "..", "packs");

/** The message fields of each chat pack. Slack has its own rule; no other service's escape syntax is assumed. */
const CHAT: Record<string, Record<string, "slack" | "any">> = {
  "slack.post_message": { text: "slack" },
  "teams.post_card": { title: "any", text: "any" },
  "mattermost.post_message": { text: "any" },
  "google_chat.post_message": { text: "any" },
  "discord.send_message": { content: "any" },
  // Not a chat: the public incident page. Whether Statuspage renders Markdown there is not confirmed (no vendor page
  // read), and anyone may be reading, so a link named by an event must not become one under the company's name.
  "statuspage.create_incident": { body: "any" },
};
/** Raw `http` destinations where a person reads `text`. */
const PEOPLE = ["{{ secrets.CHAT_WEBHOOK_URL }}", "{{ secrets.NOTIFY_USER_URL }}"];
/** Made by SANTO, never by an event. */
const OWN = /^steps\.[A-Za-z0-9_]+\.output\.case_id$/;

test("every chat pack escapes the fields that are the message", () => {
  for (const [action, want] of Object.entries(CHAT)) {
    const [pack, name] = action.split(".") as [string, string];
    const p = JSON.parse(readFileSync(join(PACKS_DIR, `${pack}.json`), "utf8")) as { actions: Record<string, { escape?: unknown }> };
    assert.deepEqual(p.actions[name]!.escape, want, action);
  }
});

test("a template's own message to a chat or a person quotes event text through chat_safe()", () => {
  const wrong: string[] = [];
  let messages = 0;
  const walk = (id: string, asks: Set<string>, x: unknown): void => {
    if (!x || typeof x !== "object") return;
    const s = x as { id?: string; type?: string; url?: string; body?: { text?: unknown } };
    if (s.type === "http" && PEOPLE.includes(s.url ?? "")) {
      messages++;
      assert.equal(typeof s.body?.text, "string", `${id} ${s.id}: the rule reads body.text`);
      for (const m of String(s.body!.text).matchAll(/\{\{(.*?)\}\}/g)) {
        const e = m[1]!.trim();
        if (/\b(event|vars|steps|item)\b/.test(e) && !OWN.test(e) && !asks.has(e) && !(e.startsWith("chat_safe(") && e.endsWith(")"))) wrong.push(`${id} ${s.id}: ${e}`);
      }
    }
    for (const v of Object.values(x)) walk(id, asks, v);
  };
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as { id: string; workflow: unknown };
    // An ask step's link is SANTO's own too.
    const asks = new Set((t.workflow as { steps: { id: string; type: string }[] }).steps.filter((s) => s.type === "ask").map((s) => `steps.${s.id}.output.url`));
    walk(t.id, asks, t.workflow);
  }
  assert.ok(messages >= 16, `only ${messages} messages checked`);
  assert.deepEqual(wrong, []);
});
