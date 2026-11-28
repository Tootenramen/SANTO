// Many tools send booleans and numbers as strings ("false", "42"; Python's str(True) is "True"). A template must not read
// them differently: `!event.body.maintenance_window` is false for the string "false", which closed a real alert as
// maintenance. Rule: for every fixture, each boolean or number in the event, sent as a string, one at a time, gives the same
// steps, calls, cases and approval cards.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";
import type { FetchResult } from "../server/security/ssrf.ts";

type Mock = { url_contains: string; status?: number; body?: unknown };
type Fixture = { name: string; event: unknown; answer?: unknown; expire?: boolean; decisions?: ("approved" | "rejected")[]; mocks?: Mock[] };
type Template = { id: string; secrets: string[]; packs?: string[]; workflow: unknown; fixtures: Fixture[] };

const DIR = import.meta.dirname;
const PACKS_DIR = join(DIR, "..", "packs");
const KEY = Buffer.alloc(32, 7);
const fake = (n: string) => (n.endsWith("_URL") ? `https://${n.toLowerCase().replace(/_/g, "-")}.example.test` : `fake-${n.toLowerCase()}-0123456789`);

/** What a run did, as a person would see it. Ids differ per run, and "True" is shown as sent, so text is compared in lower case. */
async function outcome(t: Template, fx: Fixture, event: unknown): Promise<string> {
  const calls: string[] = [];
  let clock = 1_800_000_000_000;
  let link: { id: string; token: string } | undefined;
  const fetcher = async (url: string, o: { method?: string; body?: string | Buffer } = {}): Promise<FetchResult> => {
    const u = new URL(url);
    if ((o.method ?? "GET") === "POST" && /\/(oauth2\/(v2\.0\/)?token|api\/oauth\/token)$/.test(u.pathname)) {
      return { status: 200, headers: {}, body: Buffer.from('{"access_token":"tok","token_type":"Bearer","expires_in":3600}'), truncated: false };
    }
    calls.push(`${o.method ?? "GET"} ${u.host}${u.pathname}`);
    const l = /\/task\/(tsk_[a-f0-9]{16})#t=([A-Za-z0-9_-]+)/.exec(String(o.body ?? ""));
    if (l) link = { id: l[1]!, token: l[2]! };
    const mock = (fx.mocks ?? []).find((x) => url.includes(x.url_contains));
    return { status: mock?.status ?? 200, headers: {}, body: Buffer.from(JSON.stringify(mock?.body ?? { ok: true })), truncated: false };
  };
  const app = makeApp({ key: KEY, fetcher: fetcher as never, packsDir: PACKS_DIR, publicUrl: "https://hooks.example.test", now: () => clock });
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

const leaves = (o: unknown, path: string[] = []): string[][] => Object.entries((o ?? {}) as Record<string, unknown>).flatMap(([k, v]) => (v && typeof v === "object"
  ? leaves(v, [...path, k])
  : typeof v === "boolean" || typeof v === "number" ? [[...path, k]] : []));

/** The event with the values at `paths` sent as text. Booleans are spelled "True" / "False": a read that handles those handles
 *  the lower-case spelling too, and one that forgot `lower()` fails here. */
function asText(event: unknown, paths: string[][]): unknown {
  const copy = structuredClone(event);
  for (const path of paths) {
    const at = path.slice(0, -1).reduce((x, k) => (x as Record<string, unknown>)[k], copy) as Record<string, unknown>;
    const v = at[path.at(-1)!];
    at[path.at(-1)!] = typeof v === "boolean" ? (v ? "True" : "False") : String(v);
  }
  return copy;
}

for (const file of readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()) {
  const t = JSON.parse(readFileSync(join(DIR, file), "utf8")) as Template;
  if (!t.fixtures.some((f) => leaves(f.event).length)) continue;
  test(`${t.id}: a boolean or number sent as a string changes nothing`, async () => {
    const wrong: string[] = [];
    for (const fx of t.fixtures) {
      const paths = leaves(fx.event);
      if (!paths.length) continue;
      const base = await outcome(t, fx, fx.event);
      // All at once keeps the suite fast; only a difference is then traced to the values that cause it, one at a time.
      if (await outcome(t, fx, asText(fx.event, paths)) === base) continue;
      const causes: string[] = [];
      for (const path of paths) if (await outcome(t, fx, asText(fx.event, [path])) !== base) causes.push(path.join("."));
      wrong.push(`${fx.name}: ${causes.join(", ") || "only all of them together"}`);
    }
    assert.deepEqual(wrong, []);
  });
}
