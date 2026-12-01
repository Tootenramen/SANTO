// Runs one template fixture on the real engine (mocked egress, scripted decisions) and returns what a person would see.
// Shared by the rules that change a fixture's event and compare (string_booleans.test.ts, missing_fields.test.ts).
import "./own_tmp.ts"; // first: temp folders go inside one that is removed
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";
import type { FetchResult } from "../server/security/ssrf.ts";

export type Mock = { url_contains: string; status?: number; body?: unknown };
export type Fixture = { name: string; event: unknown; answer?: unknown; expire?: boolean; decisions?: ("approved" | "rejected")[]; mocks?: Mock[] };
export type Template = { id: string; secrets: string[]; packs?: string[]; workflow: unknown; fixtures: Fixture[] };

export const DIR = import.meta.dirname;
const PACKS_DIR = join(DIR, "..", "packs");
const KEY = Buffer.alloc(32, 7);
const fake = (n: string) => (n.endsWith("_URL") ? `https://${n.toLowerCase().replace(/_/g, "-")}.example.test` : `fake-${n.toLowerCase()}-0123456789`);

/** A directory holding only the packs a template uses: loading all of them for every run is most of the cost. */
const packDirs = new Map<string, string>();
export function packsFor(t: { packs?: string[] }): string {
  const key = (t.packs ?? []).join(",");
  let dir = packDirs.get(key);
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
    for (const p of t.packs ?? []) copyFileSync(join(PACKS_DIR, `${p}.json`), join(dir, `${p}.json`));
    packDirs.set(key, dir);
  }
  return dir;
}

/** What a run did, as a person would see it. Ids differ per run, and "True" is shown as sent, so text is compared in lower case. */
/** `sent`, when given, collects every request body as it left SANTO. */
export async function outcome(t: Template, fx: Fixture, event: unknown, sent?: { url: string; body: string }[]): Promise<string> {
  const calls: string[] = [];
  let clock = 1_800_000_000_000;
  let link: { id: string; token: string } | undefined;
  const fetcher = async (url: string, o: { method?: string; body?: string | Buffer } = {}): Promise<FetchResult> => {
    const u = new URL(url);
    if ((o.method ?? "GET") === "POST" && /\/(oauth2\/(v2\.0\/)?token|api\/oauth\/token)$/.test(u.pathname)) {
      return { status: 200, headers: {}, body: Buffer.from('{"access_token":"tok","token_type":"Bearer","expires_in":3600}'), truncated: false };
    }
    calls.push(`${o.method ?? "GET"} ${u.host}${u.pathname}`);
    sent?.push({ url, body: String(o.body ?? "") });
    const l = /\/task\/(tsk_[a-f0-9]{16})#t=([A-Za-z0-9_-]+)/.exec(String(o.body ?? ""));
    if (l) link = { id: l[1]!, token: l[2]! };
    const mock = (fx.mocks ?? []).find((x) => url.includes(x.url_contains));
    return { status: mock?.status ?? 200, headers: {}, body: Buffer.from(JSON.stringify(mock && "body" in mock ? mock.body : { ok: true })), truncated: false };
  };
  const app = makeApp({ key: KEY, dbPath: ":memory:", fetcher: fetcher as never, packsDir: packsFor(t), publicUrl: "https://hooks.example.test", now: () => clock });
  const secrets = [...t.secrets, ...(t.packs ?? []).flatMap((p) => (JSON.parse(readFileSync(join(PACKS_DIR, `${p}.json`), "utf8")) as { secrets?: string[] }).secrets ?? [])];
  for (const n of secrets) app.secrets.set(n, fake(n));
  const hook = app.createHook({ name: t.id, auth: "none" });
  assert.equal(app.saveWorkflow(JSON.parse(JSON.stringify(t.workflow).replace('"$HOOK"', JSON.stringify(hook.id)))).ok, true);
  const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(event)), authReason: "test", source: "test" });
  const runId = r.runs[0];
  if (!runId) return "no run";
  await app.engine.idle();
  if (fx.answer !== undefined || fx.expire) {
    if (fx.expire) { clock += 7 * 864e5; app.tick(); } else if (link) app.engine.answerTask(link.id, link.token, fx.answer as never);
    await app.engine.idle();
  }
  const decisions = [...(fx.decisions ?? [])];
  const cards: string[] = [];
  for (;;) {
    const a = app.db.prepare("SELECT id, message FROM approvals WHERE run_id=? AND status='pending'").get(runId) as { id: string; message: string } | undefined;
    if (!a) break;
    cards.push(a.message);
    app.engine.decide(a.id, decisions.shift() ?? "rejected", "analyst");
    await app.engine.idle();
  }
  const status = (app.db.prepare("SELECT status FROM runs WHERE id=?").get(runId) as { status: string }).status;
  const steps = app.db.prepare("SELECT step_id, status FROM run_steps WHERE run_id=? ORDER BY idx").all(runId) as { step_id: string; status: string }[];
  const cases = app.db.prepare("SELECT title, severity FROM cases WHERE run_id=?").all(runId) as { title: string; severity: string }[];
  return JSON.stringify({ status, steps: steps.map((s) => `${s.step_id}:${s.status}`), calls, cards, cases: cases.map((c) => `${c.severity}: ${c.title}`) })
    .replace(/(case|run|tsk|apr)_[a-f0-9]+/g, "ID").toLowerCase();
}
