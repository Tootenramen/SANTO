// Four rules that landed with nothing npm test could fail on (mutants survived their first tests, quality cycle 23).
//   node --disable-warning=ExperimentalWarning --test tests/qa_c23_gaps.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, listen, startIngress } from "./helpers.ts";
import { explainRunFromDb } from "../server/ai/explain.ts";
import { outcome, DIR } from "../templates/fixture_run.ts";
import type { Template } from "../templates/fixture_run.ts";
import { crowdstrikeFake } from "../packs/fakes/crowdstrike.ts";
import { pullOnce } from "../scripts/crowdstrike_pull.ts";

const here = dirname(fileURLToPath(import.meta.url));

// The record the real engine keeps for a failed loop says its list is not the whole account. Without that, the
// explanation reads the record as complete and says nothing about the calls that passed and are not listed.
test("a real failed loop is marked partway, and the explanation says not all of its calls are listed", async () => {
  const mock = await listen((req, res) => { let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    if (body.includes("bad")) { res.writeHead(500); res.end("no"); return; }
    res.setHeader("content-type", "application/json"); res.end('{"done":false}'); }); });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } },
      http: { method: "POST", url: `${mock.url}/note`, body: { host: "{{ input.host }}" } }, accepted_when: "output.body.done == true" },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "each", type: "foreach", items: "{{ event.body.hosts }}", do: { id: "one", type: "action", action: "t.note", input: { host: "{{ item }}" } } },
    ] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"hosts":["a","bad"]}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const row = app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='each'").get(run) as { input_json: string };
    assert.equal((JSON.parse(row.input_json) as { partway?: unknown }).partway, true);
    assert.match(explainRunFromDb(app.db, run)!.headline, /and not all of them are listed here\./);
  } finally { await mock.close(); }
});

test("the run page's line for a failed loop says calls it made may have reached the other system", () => {
  const src = readFileSync(join(here, "..", "web", "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
  const part = (from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
  const source = `${part("function partwayLine", "function stepWhy")}${part("function stepWhy", "async function runDetail")};stepWhy`;
  const stepWhy = vm.runInNewContext(source, { CUT_OFF_WHY: "" }) as (s: unknown, def: unknown, run: unknown) => string;
  const why = stepWhy({ type: "foreach", status: "failed", error: "item 1: http 500", input_json: null }, { do: { type: "action" } }, {});
  assert.ok(why.endsWith(" Calls it made before it failed may have reached the other system, and they are not listed here. Check there before anything is run again."), why);
});

test("the EPSS lookup is sent a CVE id in capitals, however the scanner wrote it", async () => {
  const t = JSON.parse(readFileSync(join(DIR, "vulnerability-triage.json"), "utf8")) as Template;
  const fx = t.fixtures[0]!;
  const sent: { url: string; body: string }[] = [];
  await outcome(t, fx, { ...(fx.event as object), cve: "cve-2024-3400" }, sent);
  const asked = sent.filter((s) => s.url.includes("api.first.org"));
  assert.equal(asked.length, 1);
  assert.equal(new URL(asked[0]!.url).searchParams.get("cve"), "CVE-2024-3400");
});

// A whole number above 2^53 in an alert must reach SANTO as the digits CrowdStrike sent, not as another number. The
// stand-in writes the digits into its reply text, because a JavaScript number could not hold them.
test("the puller hands an alert on with a long whole number's own digits", async () => {
  const BIG = "12345678901234567891";
  const when = new Date(Date.now() - 10 * 60_000).toISOString();
  const fake = crowdstrikeFake({ clientId: "i", clientSecret: "s", alerts: [{ composite_id: "standin:ind:1", created_timestamp: when, severity: 30, process_id: "@BIG@" }] });
  let rewritten = 0;
  const falcon = createServer((req, res) => {
    const end = res.end.bind(res) as (chunk?: unknown) => typeof res;
    res.end = ((chunk?: unknown) => end(typeof chunk === "string" ? chunk.replace('"@BIG@"', () => { rewritten++; return BIG; }) : chunk)) as typeof res.end;
    fake.handler(req, res);
  });
  await new Promise<void>((ok) => falcon.listen(0, "127.0.0.1", ok));
  const app = makeApp({});
  const ingress = await startIngress(app);
  try {
    const hook = app.createHook({ name: "cs", auth: "bearer" });
    const r = await pullOnce({ baseUrl: `http://127.0.0.1:${(falcon.address() as AddressInfo).port}`, clientId: "i", clientSecret: "s", hookUrl: `${ingress.url}/hook/${hook.id}`, hookSecret: hook.secret!, since: new Date(Date.now() - 3_600_000).toISOString(), allowLocalStandIn: true });
    assert.equal(r.delivered, 1);
    assert.equal(rewritten, 1, "the stand-in's reply held the long number");
    const stored = app.db.prepare("SELECT * FROM events").get() as Record<string, unknown>;
    const text = Object.values(stored).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString("utf8") : String(v))).join("\n");
    assert.ok(text.includes(`"${BIG}"`), "the stored event holds the digits as sent");
  } finally { await ingress.close(); falcon.closeAllConnections(); falcon.close(); }
});

// "5 succeeded" alone would hide the ones among them whose reply did not confirm a change.
test("ANA's summary of the last runs says how many had a change that was not confirmed", async () => {
  const src = readFileSync(join(here, "..", "web", "src", "90_ana.js"), "utf8").replace(/\r\n/g, "\n");
  const a = src.indexOf("async function anaNow"), b = src.indexOf("// One step in ANA's words", a);
  assert.ok(a >= 0 && b > a, "anaNow");
  const summary = async (runs: unknown[]) => {
    const ask = vm.runInNewContext(`${src.slice(a, b)};anaNow`, {
      api: async (_m: string, path: string) => (path.startsWith("/api/runs") ? runs : null),
      S: { approvals: [], workflows: [], hooks: [], feed: [] }, plural: (n: number, w: string) => `${n} ${w}`,
      describe: () => ({ text: "" }), anaLine: (...x: unknown[]) => x, anaList: (x: unknown) => x, anaText: (x: unknown) => x,
      refreshCounts: async () => {}, h: (_t: string, _a: unknown, ...kids: unknown[]) => kids,
    }) as () => Promise<unknown>;
    return JSON.stringify(await ask());
  };
  assert.match(await summary([{ status: "succeeded", unconfirmed: true }, { status: "succeeded", unconfirmed: false }]), /In 1 of those, whatever the status says, a reply did not confirm a change/);
  assert.doesNotMatch(await summary([{ status: "succeeded", unconfirmed: false }]), /did not confirm/);
});
