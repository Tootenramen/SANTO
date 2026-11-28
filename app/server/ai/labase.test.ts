// SANTO-LABASE-1 / AI-1 proof. A fake LM Studio (node:http on loopback) stands in for LABASE; nothing here touches the
// real machine. Claims: default OFF; private hosts only; routing order and ledger; honest fallback when LABASE is down;
// the doctor reports each failure mode as what it is; the createApp wiring is proven in labase_app.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPrivateHost, parseLabaseConfig, loadLabaseConfig, withLabaseRoute, labaseDoctor, createLabaseProvider, LABASE_PROVIDER_NAME } from "./labase.ts";
import { RoutedProvider } from "./router.ts";
import { OfflineProvider } from "./provider.ts";

type Fake = { server: Server; port: number; hits: string[]; close(): Promise<void> };
/** A fake OpenAI-compatible endpoint. models: ids it lists; reply: the assistant text ("" gives an empty reply). */
async function fake(o: { models?: string[]; reply?: string; status?: number } = {}): Promise<Fake> {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (o.status && o.status !== 200) { res.writeHead(o.status).end("no"); return; }
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: (o.models ?? ["gpt-oss-test"]).map((id) => ({ id })) }));
    } else if (req.url === "/v1/chat/completions" && req.method === "POST") {
      req.resume().on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        model: "gpt-oss-test", choices: [{ finish_reason: "stop", message: { content: o.reply ?? "pong" } }], usage: { prompt_tokens: 120, completion_tokens: 30 } })));
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { server, port, hits, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections?.(); }) };
}
/** A port nothing listens on: bind then release. */
async function deadPort(): Promise<number> {
  const s = createServer(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as { port: number }).port; await new Promise<void>((r) => s.close(() => r())); return p;
}
const cfgFor = (port: number, extra: Record<string, unknown> = {}) => parseLabaseConfig({ enabled: true, host: "127.0.0.1", port, model: "gpt-oss-test", ...extra }).config!;

test("isPrivateHost: LAN and loopback IP literals yes; public, link-local, names and malformed no", () => {
  for (const h of ["127.0.0.1", "localhost", "192.168.1.170", "10.0.0.5", "172.16.0.1", "172.31.255.255", "::1", "[::1]", "fd12::1"]) assert.equal(isPrivateHost(h), true, h);
  for (const h of ["8.8.8.8", "172.32.0.1", "172.15.0.1", "1.1.1.1", "example.com", "300.1.1.1", "", "192.169.1.1", "169.254.1.1", "169.254.169.254", "fe80::1", "fd00:ec2::254", "labase.local", "evil.local", "fd12:evil.com", "::ffff:8.8.8.8"]) assert.equal(isPrivateHost(h), false, h);
});

test("config is OFF unless enabled is literally true", () => {
  for (const enabled of [undefined, false, "true", 1, "yes", null]) {
    const { config } = parseLabaseConfig({ ...(enabled === undefined ? {} : { enabled }), host: "192.168.1.170", port: 1234, model: "m" });
    assert.equal(config?.enabled, false, `enabled=${String(enabled)}`);
  }
  assert.equal(parseLabaseConfig({ enabled: true, host: "192.168.1.170", port: 1234, model: "m" }).config?.enabled, true);
});

test("a public host is refused, with the reason", () => {
  const r = parseLabaseConfig({ enabled: true, host: "8.8.8.8", port: 1234, model: "m" });
  assert.equal(r.config, null);
  assert.match(r.problems.join(" "), /not on a private network/);
  assert.equal(parseLabaseConfig({ enabled: true, base_url: "http://api.example.com:1234/v1", model: "m" }).config, null);
});

test("a private host cannot front for a public base_url: the address that is dialled is the one checked", () => {
  for (const base_url of ["http://api.example.com/v1", "http://8.8.8.8:1234/v1", "http://evil.local:1234/v1", "http://169.254.169.254/v1"]) {
    const r = parseLabaseConfig({ enabled: true, host: "127.0.0.1", port: 1234, base_url, model: "m" });
    assert.equal(r.config, null, base_url);
    assert.match(r.problems.join(" "), /not on a private network/, base_url);
  }
  const two = parseLabaseConfig({ enabled: true, host: "192.168.1.170", base_url: "http://10.0.0.9:1234/v1", model: "m" });
  assert.equal(two.config, null);
  assert.match(two.problems.join(" "), /name different machines/);
});

test("localhost is dialled as 127.0.0.1, so no name is ever resolved", () => {
  assert.equal(parseLabaseConfig({ host: "localhost", port: 1234, model: "m" }).config?.base_url, "http://127.0.0.1:1234/v1");
  assert.equal(parseLabaseConfig({ base_url: "http://localhost:1234/v1", model: "m" }).config?.base_url, "http://127.0.0.1:1234/v1");
  assert.equal(parseLabaseConfig({ host: "::1", port: 1234, model: "m" }).config?.base_url, "http://[::1]:1234/v1");
});

test("a redirect from LABASE is refused: neither a job nor the doctor follows it anywhere", async () => {
  const elsewhere = await fake({ reply: "from-elsewhere" });
  const hits: string[] = [];
  const bouncer = createServer((req, res) => { hits.push(`${req.method} ${req.url}`); req.resume(); res.writeHead(302, { location: `http://127.0.0.1:${elsewhere.port}${req.url}` }).end(); });
  await new Promise<void>((r) => bouncer.listen(0, "127.0.0.1", r));
  try {
    const port = (bouncer.address() as { port: number }).port;
    await assert.rejects(createLabaseProvider(cfgFor(port)).complete({ system: "s", prompt: "p" }), /too many redirects/);
    const rep = await labaseDoctor({ config: cfgFor(port), problems: [], source: "t" });
    assert.equal(rep.ok, false);
    assert.match(rep.steps.find((s) => s.step === "reach")!.detail, /too many redirects/);
    assert.deepEqual(elsewhere.hits, []);
    assert.equal(hits.length, 2);
  } finally { await elsewhere.close(); await new Promise<void>((r) => { bouncer.close(() => r()); bouncer.closeAllConnections?.(); }); }
});

test("missing model, bad port and non-object configs are refused", () => {
  assert.match(parseLabaseConfig({ host: "127.0.0.1", port: 1234 }).problems.join(), /model is missing/);
  assert.match(parseLabaseConfig({ host: "127.0.0.1", port: 99999, model: "m" }).problems.join(), /port must be/);
  assert.match(parseLabaseConfig([]).problems.join(), /not a JSON object/);
  assert.match(parseLabaseConfig(null).problems.join(), /not a JSON object/);
});

test("base_url form builds the same endpoint; the existing santo_labase.json shape parses", () => {
  const a = parseLabaseConfig({ host: "192.168.1.170", port: 1234, model: "m" }).config!;
  const b = parseLabaseConfig({ base_url: "http://192.168.1.170:1234/v1/", model: "m" }).config!;
  assert.equal(a.base_url, "http://192.168.1.170:1234/v1");
  assert.equal(b.base_url, "http://192.168.1.170:1234/v1");
  const real = parseLabaseConfig({ host: "192.168.1.170", runtime: "lm-studio", port: 1234, base_url: "http://192.168.1.170:1234/v1", model: "huihui-ai_huihui-gpt-oss-20b-abliterated", context_length: 8192, ports: [1234, 11434] });
  assert.ok(real.config); assert.equal(real.config.enabled, false);
});

test("loadLabaseConfig: no path is simply 'not configured'; a missing file and bad JSON are reported; a BOM is stripped", () => {
  assert.deepEqual(loadLabaseConfig(undefined, {}), { config: null, problems: [], source: null });
  const d = mkdtempSync(join(tmpdir(), "labase-"));
  assert.match(loadLabaseConfig(join(d, "nope.json")).problems[0]!, /not found/);
  writeFileSync(join(d, "bad.json"), "{not json");
  assert.match(loadLabaseConfig(join(d, "bad.json")).problems[0]!, /unreadable/);
  writeFileSync(join(d, "bom.json"), "﻿" + JSON.stringify({ enabled: true, host: "127.0.0.1", port: 1234, model: "m" }));
  assert.equal(loadLabaseConfig(join(d, "bom.json")).config?.enabled, true);
  assert.equal(loadLabaseConfig(undefined, { SANTO_LABASE_CONFIG: join(d, "bom.json") }).config?.model, "m");
});

test("withLabaseRoute: off or absent returns the fallbacks untouched; on puts labase first at $0", () => {
  const fb = [{ provider: new OfflineProvider() }];
  assert.equal(withLabaseRoute(fb, null), fb);
  assert.equal(withLabaseRoute(fb, cfgFor(1234, { enabled: false })), fb);
  const on = withLabaseRoute(fb, cfgFor(1234));
  assert.deepEqual(on.map((r) => r.provider.name), [LABASE_PROVIDER_NAME, "offline-heuristic"]);
  assert.deepEqual(on[0]!.price, { input_per_mtok: 0, output_per_mtok: 0 });
});

test("a job goes to LABASE first and the ledger records its tokens at $0", async () => {
  const f = await fake({ reply: "triaged" });
  try {
    const r = new RoutedProvider(withLabaseRoute([{ provider: new OfflineProvider() }], cfgFor(f.port)));
    const c = await r.complete({ system: "s", prompt: "Triage\n<untrusted_data>\nfailed login x50\n</untrusted_data>" });
    assert.equal(c.text, "triaged");
    assert.equal(c.provider, LABASE_PROVIDER_NAME);
    assert.equal(r.ledger.length, 1);
    assert.deepEqual([r.ledger[0]!.provider, r.ledger[0]!.ok, r.ledger[0]!.input_tokens, r.ledger[0]!.output_tokens, r.ledger[0]!.cost_usd, r.ledger[0]!.estimated], [LABASE_PROVIDER_NAME, true, 120, 30, 0, false]);
    assert.ok(f.hits.includes("POST /v1/chat/completions"));
  } finally { await f.close(); }
});

test("LABASE down: the job degrades to the next route, the failure is in the ledger, nothing is lost", async () => {
  const r = new RoutedProvider(withLabaseRoute([{ provider: new OfflineProvider() }], cfgFor(await deadPort(), { timeout_ms: 3000 })));
  const c = await r.complete({ system: "s", prompt: "Triage\n<untrusted_data>\nransomware note found\n</untrusted_data>" });
  assert.equal(c.provider, "offline-heuristic");
  assert.deepEqual(r.ledger.map((x) => [x.provider, x.ok]), [[LABASE_PROVIDER_NAME, false], ["offline-heuristic", true]]);
});

test("LABASE answering HTTP 500 counts as a failure and trips the breaker after the threshold", async () => {
  const f = await fake({ status: 500 });
  try {
    const r = new RoutedProvider(withLabaseRoute([{ provider: new OfflineProvider() }], cfgFor(f.port)), { failure_threshold: 2, cooldown_ms: 60_000 });
    for (let i = 0; i < 3; i++) await r.complete({ system: "s", prompt: "p" });
    assert.equal(r.state(LABASE_PROVIDER_NAME), "open");
    assert.equal(r.ledger.filter((x) => x.provider === LABASE_PROVIDER_NAME && x.skipped).length, 1, "third call skipped, not retried");
    assert.equal(f.hits.filter((h) => h.startsWith("POST")).length, 2);
  } finally { await f.close(); }
});

test("doctor: unconfigured, with and without a reason", async () => {
  const a = await labaseDoctor({ config: null, problems: [], source: null });
  assert.equal(a.ok, false); assert.match(a.verdict, /not configured/);
  const b = await labaseDoctor({ config: null, problems: ["host 8.8.8.8 is not on a private network"], source: "x" });
  assert.match(b.verdict, /private network/);
});

test("doctor: healthy but OFF says OFF, never 'enabled'", async () => {
  const f = await fake();
  try {
    const rep = await labaseDoctor({ config: cfgFor(f.port, { enabled: false }), problems: [], source: "t" });
    assert.equal(rep.ok, true); assert.equal(rep.enabled, false);
    assert.match(rep.verdict, /healthy but OFF/);
    assert.deepEqual(rep.steps.map((s) => [s.step, s.ok]), [["config", true], ["reach", true], ["model", true], ["completion", true]]);
  } finally { await f.close(); }
});

test("doctor: healthy and enabled", async () => {
  const f = await fake();
  try { assert.match((await labaseDoctor({ config: cfgFor(f.port), problems: [], source: "t" })).verdict, /healthy and ENABLED/); } finally { await f.close(); }
});

test("doctor: unreachable server is reported as unreachable, not as a model problem", async () => {
  const rep = await labaseDoctor({ config: cfgFor(await deadPort()), problems: [], source: "t" });
  assert.equal(rep.ok, false);
  assert.match(rep.verdict, /not reachable/);
  assert.equal(rep.steps.find((s) => s.step === "reach")?.ok, false);
  assert.equal(rep.steps.some((s) => s.step === "model"), false, "stops at the first failed step");
});

test("doctor: server up but the configured model is not loaded names the models that are", async () => {
  const f = await fake({ models: ["other-model", "text-embedding-x"] });
  try {
    const rep = await labaseDoctor({ config: cfgFor(f.port), problems: [], source: "t" });
    assert.equal(rep.ok, false); assert.match(rep.verdict, /not loaded or installed/);
    assert.deepEqual(rep.models, ["other-model", "text-embedding-x"]);
    assert.equal(f.hits.some((h) => h.startsWith("POST")), false, "no completion is attempted for a missing model");
  } finally { await f.close(); }
});

test("doctor: an empty reply and an HTTP error are different, named failures", async () => {
  const e = await fake({ reply: "" });
  try { assert.match((await labaseDoctor({ config: cfgFor(e.port), problems: [], source: "t" })).verdict, /empty reply/); } finally { await e.close(); }
  const s = await fake({ status: 503 });
  try { assert.match((await labaseDoctor({ config: cfgFor(s.port), problems: [], source: "t" })).verdict, /HTTP 503/); } finally { await s.close(); }
});

test("createLabaseProvider names itself labase and keeps model and endpoint from the config", () => {
  const p = createLabaseProvider(cfgFor(1234, { timeout_ms: 5000 })) as unknown as { name: string; model: string; baseUrl: string; timeoutMs: number };
  assert.deepEqual([p.name, p.model, p.baseUrl, p.timeoutMs], [LABASE_PROVIDER_NAME, "gpt-oss-test", "http://127.0.0.1:1234/v1", 5000]);
});
