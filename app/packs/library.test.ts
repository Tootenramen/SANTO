// PAR-2 integration pack library. Every packs/<id>.json must load (validatePack == []), carry honest catalogue metadata,
// route every action through an overridable base (config.base_url or an operator-sealed *_URL secret) and come with
// fixtures in packs/fixtures/<id>.json. Each fixture CALLS the action through a real workflow against a local mock and
// asserts the exact request (method, path+query, auth header, body) and the mapped output, or the exact fail-closed
// error for bad input. Proves the declared shape; does NOT prove the live API (every pack says verified: false).
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { validatePack } from "../server/packs/packs.ts";
import type { Pack } from "../server/packs/packs.ts";

type Case = {
  action: string; input: unknown; response?: { status?: number; body?: unknown };
  expect?: { method: string; url: string; headers?: Record<string, string>; body?: unknown; output?: unknown };
  expect_error?: string;
};
type Fixtures = { pack: string; cases: Case[] };
type Seen = { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: string };

const DIR = import.meta.dirname;
const CATEGORIES = ["chat", "ticketing", "paging", "email", "identity", "edr", "cloud", "threat-intel", "siem", "network", "case-management", "generic", "device-management", "vulnerability"];
const MIN_PACKS = Number(process.env.SANTO_MIN_PACKS ?? 40);
const files = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort();
const packs = files.map((f) => ({ file: f, p: JSON.parse(readFileSync(join(DIR, f), "utf8")) as Pack }));
const BASE = /^\{\{\s*(config\.base_url|secrets\.[A-Za-z0-9_]+_URL)\s*\}\}/;

test(`library: at least ${MIN_PACKS} packs, unique ids, every category used`, () => {
  assert.ok(packs.length >= MIN_PACKS, `packs: ${packs.length}`);
  assert.equal(new Set(packs.map((x) => x.p.id)).size, packs.length);
  const used = new Set(packs.map((x) => x.p.category));
  for (const c of CATEGORIES) assert.ok(used.has(c), `category ${c} has no pack`);
});

for (const { file, p } of packs) {
  test(`pack ${file}`, async () => {
    assert.deepEqual(validatePack(p), [], "validatePack accepts it");
    assert.equal(`${p.id}.json`, file, "id matches the file name");
    assert.ok(CATEGORIES.includes(p.category ?? ""), `category ${p.category}`);
    assert.equal(p.verified, false, "unverified until a live credential test exists");
    assert.ok(p.description && p.description.length >= 30, "a real description");
    assert.ok(p.vendor, "vendor named");
    assert.ok(p.docs_url?.startsWith("https://"), "docs_url points at the public API reference");
    const base = p.config?.base_url;
    if (base !== undefined) assert.ok(p.egress_hosts.some((h) => h === new URL(String(base)).host || (h.startsWith("*.") && new URL(String(base)).host.endsWith(h.slice(1)))), "default base_url host is in egress_hosts");
    for (const [n, a] of Object.entries(p.actions)) {
      assert.match(a.http.url, BASE, `${n}: url starts with {{ config.base_url }} or an operator *_URL secret`);
      assert.ok(a.title && a.description, `${n}: title and description`);
      assert.equal(a.input_schema.type, "object", `${n}: input is an object`);
      assert.equal(a.input_schema.additionalProperties, false, `${n}: input closed (additionalProperties false)`);
      // Anything that is not a plain read either waits for a human, is flagged read_only (a POST that only reads, usable as an
      // agent read tool), or carries a written reason why it may run unattended (notify, ticket, page, log).
      const g = a as typeof a & { read_only?: boolean; ungated_reason?: string };
      if (!["GET", "HEAD"].includes((a.http.method ?? "GET").toUpperCase())) {
        assert.ok(a.requires_approval === true || g.read_only === true || (typeof g.ungated_reason === "string" && g.ungated_reason.length >= 20), `${n}: non-GET needs requires_approval, read_only or ungated_reason`);
      }
      if (g.read_only) assert.ok(!a.requires_approval && !g.ungated_reason, `${n}: read_only excludes the other two`);
    }

    // --- fixtures: every action is called at least once against a local mock ---------------------------------------------
    const fxFile = join(DIR, "fixtures", file);
    assert.ok(existsSync(fxFile), `fixtures/${file} exists`);
    const fx = JSON.parse(readFileSync(fxFile, "utf8")) as Fixtures;
    assert.equal(fx.pack, p.id);
    for (const n of Object.keys(p.actions)) assert.ok(fx.cases.some((c) => c.action === n && c.expect), `action ${n} has a success fixture`);
    assert.ok(fx.cases.some((c) => c.expect_error), "at least one fail-closed fixture");

    let reply: Case["response"] = undefined;
    const seen: Seen[] = [];
    const tokenReqs: string[] = [];
    const mock = await listen((req, res) => {
      let b = ""; req.on("data", (c) => (b += c));
      req.on("end", () => {
        // CORE-8 oauth2_client_credentials: the engine mints a token before the action call. Answer it here, outside `seen`.
        if (req.method === "POST" && /\/(oauth2\/(v2\.0\/|v1\/)?token|api\/oauth\/token)$/.test(req.url ?? "")) {
          tokenReqs.push(b);
          res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ access_token: `tok-${p.id}`, token_type: "Bearer", expires_in: 3600 }));
          return;
        }
        seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: b });
        res.writeHead(reply?.status ?? 200, { "content-type": "application/json" }); res.end(JSON.stringify(reply?.body ?? {}));
      });
    });
    try {
      const app = makeApp({ packsDir: DIR });
      assert.ok(app.packs.byId.has(p.id), `pack loaded (errors: ${JSON.stringify(app.packs.errors.filter((e) => e.file === file))})`);
      const fake = (s: string) => (s.endsWith("_URL") ? `${mock.url}/hook/${s.toLowerCase()}` : `fake-${s.toLowerCase()}-0123456789`);
      for (const s of p.secrets ?? []) app.secrets.set(s, fake(s));
      const bases = Object.fromEntries(Object.keys(p.config ?? {}).filter((k) => k.endsWith("_base")).map((k) => [k, mock.url])); // e.g. login_base for the token endpoint
      const cfg = app.configurePack(p.id, { config: { ...(p.config ?? {}), ...bases, ...(base !== undefined ? { base_url: mock.url } : {}) }, egress_hosts: [`127.0.0.1:${mock.port}`] });
      assert.deepEqual(cfg.errors, [], "configurePack to the mock");
      const hook = app.createHook({ name: p.id, auth: "none" });
      let i = 0;
      for (const c of fx.cases) {
        const label = `${p.id}.${c.action} #${i}`;
        const a = p.actions[c.action];
        assert.ok(a, `${label}: action exists`);
        reply = c.response;
        const before = seen.length;
        const steps = [...(a.requires_approval ? [{ id: "ask", type: "approval", message: "go?" }] : []), { id: "act", type: "action", action: `${p.id}.${c.action}`, input: c.input }];
        const wid = `w${i++}`;
        const saved = app.saveWorkflow({ id: wid, name: wid, trigger: { hook: hook.id, when: `event.body.n == '${wid}'` }, steps });
        assert.deepEqual(saved.errors, [], `${label}: workflow saves`);
        const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n: wid })), authReason: "t", source: "t" }).runs[0]!;
        await app.engine.idle();
        const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(rid) as { id: string } | undefined;
        if (apr) { app.engine.decide(apr.id, "approved", "fixture"); await app.engine.idle(); }
        const run = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null };
        if (c.expect_error) {
          assert.equal(run.status, "failed", `${label}: fails closed`);
          assert.match(run.error ?? "", new RegExp(c.expect_error), `${label}: error`);
          assert.equal(seen.length, before, `${label}: nothing was sent`);
          continue;
        }
        const e = c.expect!;
        assert.equal(run.status, "succeeded", `${label}: run (error: ${run.error})`);
        assert.equal(seen.length, before + 1, `${label}: exactly one request`);
        const r = seen[seen.length - 1]!;
        const prefix = new URL(base !== undefined ? mock.url : fake((/secrets\.([A-Za-z0-9_]+)/.exec(a.http.url) ?? [])[1] ?? "")).pathname.replace(/\/$/, "");
        assert.equal(r.method, e.method, `${label}: method`);
        assert.equal(r.url, prefix + e.url, `${label}: path and query`);
        for (const [h, v] of Object.entries(e.headers ?? {})) assert.equal(r.headers[h.toLowerCase()], v, `${label}: header ${h}`);
        if (e.body !== undefined) assert.deepEqual(typeof e.body === "string" ? r.body : JSON.parse(r.body), e.body, `${label}: body`);
        else assert.equal(r.body, "", `${label}: no body`);
        if (e.output !== undefined) {
          const out = app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='act'").get(rid) as { output_json: string };
          assert.deepEqual(JSON.parse(out.output_json), e.output, `${label}: mapped output`);
        }
      }
      const auth = (p as Pack & { auth?: { type: string } }).auth;
      if (auth?.type === "oauth2_client_credentials") {
        assert.ok(tokenReqs.length >= 1, "a client-credentials token was minted");
        for (const t of tokenReqs) assert.match(t, /grant_type=client_credentials/, "token request is a client-credentials grant");
      } else assert.equal(tokenReqs.length, 0, "no token request without an oauth2 auth block");
      const recorded = JSON.stringify(app.db.prepare("SELECT input_json, output_json FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all());
      for (const s of p.secrets ?? []) if (!s.endsWith("_URL")) assert.ok(!recorded.includes(fake(s)), `secret ${s} never recorded`);
      assert.ok(!recorded.includes(`tok-${p.id}`), "a minted access token is never recorded");
      assert.equal(app.audit.verify().ok, true, "audit chain verifies");
    } finally { await mock.close(); }
  });
}
