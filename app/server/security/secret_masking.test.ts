// Secret masking regression (security lane). Every secret a pack puts in a URL, header or body must be masked in what the
// run records, in EVERY encoding the engine produces (raw, JSON-escaped, percent-encoded, form-encoded). Found 2026-10-27:
// percent-encoded secrets in pack URLs were stored unmasked in run_steps.input_json.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import type { FetchResult } from "./ssrf.ts";

const NASTY = (n: string) => `${n}+k/e y="q"&z=1%41é`; // + / space quote & % and a non-ASCII char
const variants = (s: string) => [s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s), encodeURIComponent(s).replace(/%20/g, "+"), new URLSearchParams({ x: s }).toString().slice(2)];

const CASES: [action: string, secrets: string[], input: Record<string, unknown>][] = [
  ["mattermost.post_message", ["MATTERMOST_HOOK_KEY"], { text: "hi" }],
  ["shodan.host", ["SHODAN_API_KEY"], { ip: "8.8.8.8" }],
  ["discord.send_message", ["DISCORD_WEBHOOK_ID", "DISCORD_WEBHOOK_TOKEN"], { content: "hi" }],
  ["google_chat.post_message", ["GOOGLE_CHAT_KEY", "GOOGLE_CHAT_TOKEN"], { text: "hi" }],
  ["teams.post_card", ["TEAMS_WEBHOOK_SIG"], { title: "t", text: "x" }],
];

test("secret masking: no encoding of a pack secret survives into run records, errors or the audit", async () => {
  const fetcher = async (): Promise<FetchResult> => ({ status: 200, headers: {}, body: Buffer.from("{}"), truncated: false });
  const app = makeApp({ fetcher: fetcher as never, dbPath: ":memory:" });
  const hook = app.createHook({ name: "h", auth: "none" });
  const all: string[] = [];
  for (const [action, names, input] of CASES) {
    for (const n of names) { app.secrets.set(n, NASTY(n)); all.push(NASTY(n)); }
    const id = action.replace(/[^a-z]/g, "-");
    assert.deepEqual(app.saveWorkflow({ id, name: id, trigger: { hook: hook.id }, steps: [{ id: "a", type: "action", action, input }] }).errors, [], action);
  }
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  const runs = app.db.prepare("SELECT status, error FROM runs").all() as { status: string; error: string | null }[];
  assert.equal(runs.filter((r) => r.status === "succeeded").length, CASES.length, JSON.stringify(runs));
  const recorded = [
    ...(app.db.prepare("SELECT input_json, output_json, error FROM run_steps").all() as Record<string, string | null>[]).flatMap((r) => Object.values(r)),
    ...(app.db.prepare("SELECT error FROM runs").all() as { error: string | null }[]).map((r) => r.error),
    ...(app.db.prepare("SELECT data_json FROM audit").all() as { data_json: string }[]).map((r) => r.data_json),
  ].filter((x): x is string => typeof x === "string").join("\n");
  const leaks = all.flatMap((s) => variants(s).filter((v) => recorded.includes(v)).map((v) => `${s.split("+")[0]} as ${v}`));
  assert.deepEqual(leaks, []);
  assert.ok(recorded.includes("***"), "masking actually happened");
});
