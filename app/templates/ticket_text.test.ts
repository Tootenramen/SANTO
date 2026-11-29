// GitHub, GitLab, Linear, TheHive and Zendesk read a ticket's description as Markdown: "@name" notifies a person or a team, "[label](address)"
// hides where a link goes, and an image loads from wherever it points. An advisory summary or a file name must not do that,
// so these packs declare `escape` on the description (server/packs/escape.ts). No live service was tried.
// Not covered: Jira and ServiceNow markup, and a GitLab quick action (a line starting with "/"); `any` handles neither.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

const MARKDOWN: Record<string, Record<string, "any">> = {
  "github.create_issue": { body: "any" },
  "github.comment": { body: "any" },
  "gitlab.create_issue": { description: "any" },
  "linear.create_issue": { description: "any" },
  "thehive.create_alert": { description: "any" },
  "thehive.comment_case": { message: "any" },
  "zendesk.create_ticket": { body: "any" },
};

test("every Markdown ticket pack escapes the description", () => {
  for (const [action, want] of Object.entries(MARKDOWN)) {
    const [pack, name] = action.split(".") as [string, string];
    const p = JSON.parse(readFileSync(join(DIR, "..", "packs", `${pack}.json`), "utf8")) as { actions: Record<string, { escape?: unknown }> };
    assert.deepEqual(p.actions[name]!.escape, want, action);
  }
});

const HOSTILE = "x @acme/sec [reset here](https://evil.example/a) ![](https://evil.example/p.png) <img src=y>";

type Body = { body?: string; description?: string; variables?: { input: { description: string } }; ticket?: { comment: { body: string } } };
/** Template, the event field its description quotes, where the issue is sent, and where the description is in that body. */
const SENT: [string, string[], string, (b: Body) => string | undefined][] = [
  ["dependency-advisory", ["alert", "security_advisory", "summary"], "api.github.com", (b) => b.body],
  ["sast-finding-to-engineering", ["file"], "api.linear.app", (b) => b.variables?.input.description],
  ["scanner-noise-triage", ["sensor"], "thehive", (b) => b.description],
  ["customer-data-incident-notice", ["summary"], "zendesk", (b) => b.ticket?.comment.body],
];

for (const [id, path, host, description] of SENT) {
  test(`${id}: text from the event reaches the issue with nothing that pings or hides a link`, async () => {
    const t = JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as Template;
    let checked = 0;
    for (const fx of t.fixtures) {
      const event = structuredClone(fx.event) as Record<string, unknown>;
      let at: Record<string, unknown> | undefined = event;
      for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
      if (!at) continue;
      at[path.at(-1)!] = HOSTILE;
      const sent: { url: string; body: string }[] = [];
      await outcome(t, fx, event, sent);
      for (const r of sent.filter((x) => new URL(x.url).host.includes(host))) {
        const text = description(JSON.parse(r.body) as Body) ?? "";
        checked++;
        assert.ok(text.includes("reset here"), `the quoted text is not in the description: ${text}`);
        assert.doesNotMatch(text, /@acme|\]\(|<img/, text);
        assert.ok(text.includes("https://evil.example/a"), "a bare address is left as it was");
      }
    }
    assert.ok(checked > 0, "no fixture sent the ticket");
  });
}
