// Mock-proving a pack (FR33 Bible F12): run every case through a REAL workflow on a THROWAWAY app instance against a local
// loopback mock, and compare the exact request that went out (method, path+query, auth header, body). Used on generated packs, so
// "the connector works" always means "it sends exactly what your example call sent, and nothing else, and fails closed on bad
// input". It proves the declared shape, never the live service: the pack stays verified:false.
// The throwaway app has its own temp data dir and temp pack dir; nothing touches the caller's database, secrets or packs.
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { createApp } from "../app.ts";
import type { Pack } from "./packs.ts";
import type { Case } from "./generate.ts";

export type MockResult = { ok: boolean; results: { label: string; ok: boolean; detail?: string }[] };

export async function mockTest(pack: Pack, cases: Case[], mk: typeof createApp): Promise<MockResult> {
  const results: MockResult["results"] = [];
  const pass = (label: string, ok: boolean, detail?: string) => results.push({ label, ok, ...(ok ? {} : { detail }) });
  const root = mkdtempSync(join(tmpdir(), "hf-mocktest-"));
  const packsDir = join(root, "packs"); mkdirSync(packsDir);
  writeFileSync(join(packsDir, `${pack.id}.json`), JSON.stringify(pack));
  type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
  const seen: Seen[] = [];
  let reply: Case["response"];
  const server = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => { seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: b }); res.writeHead(reply?.status ?? 200, { "content-type": "application/json" }); res.end(JSON.stringify(reply?.body ?? {})); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  let app: ReturnType<typeof createApp> | undefined;
  try {
    app = mk({ dataDir: join(root, "data"), packsDir, allowPrivate: true, allowUnsignedPacks: true });
    pass("the pack loads", app.packs.byId.has(pack.id), JSON.stringify(app.packs.errors));
    if (!app.packs.byId.has(pack.id)) return { ok: false, results };
    for (const s of pack.secrets ?? []) app.secrets.set(s, `fake-${s.toLowerCase()}-0123456789`);
    const cfg = app.configurePack(pack.id, { config: { ...(pack.config ?? {}), base_url: base }, egress_hosts: [`127.0.0.1:${port}`] });
    pass("the pack accepts the mock as its base", (cfg.errors ?? []).length === 0, JSON.stringify(cfg.errors));
    const hook = app.createHook({ name: pack.id, auth: "none" });
    let i = 0;
    for (const c of cases) {
      const label = `${pack.id}.${c.action} ${c.expect_error ? "rejects bad input" : "sends your example"}`;
      const a = pack.actions[c.action];
      if (!a) { pass(label, false, "action missing"); continue; }
      reply = c.response; const before = seen.length;
      const wid = `w${i++}`;
      const steps = [...(a.requires_approval ? [{ id: "ask", type: "approval", message: "go?" }] : []), { id: "act", type: "action", action: `${pack.id}.${c.action}`, input: c.input }];
      const saved = app.saveWorkflow({ id: wid, name: wid, trigger: { hook: hook.id, when: `event.body.n == '${wid}'` }, steps });
      if ((saved.errors ?? []).length) { pass(label, false, "workflow does not save: " + JSON.stringify(saved.errors)); continue; }
      const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n: wid })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(rid) as { id: string } | undefined;
      if (apr) { app.engine.decide(apr.id, "approved", "mocktest"); await app.engine.idle(); }
      const run = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null };
      if (c.expect_error) {
        const ok = run.status === "failed" && new RegExp(c.expect_error, "i").test(run.error ?? "") && seen.length === before;
        pass(label, ok, `status ${run.status}, error "${run.error}", requests sent: ${seen.length - before}`);
        continue;
      }
      const e = c.expect!, r = seen[seen.length - 1];
      const problems: string[] = [];
      if (run.status !== "succeeded") problems.push(`run ${run.status}: ${run.error}`);
      else if (seen.length !== before + 1 || !r) problems.push(`expected exactly 1 request, saw ${seen.length - before}`);
      else {
        if (r.method !== e.method) problems.push(`method ${r.method} != ${e.method}`);
        if (r.url !== e.url) problems.push(`path ${r.url} != ${e.url}`);
        for (const [h, v] of Object.entries(e.headers ?? {})) if (r.headers[h.toLowerCase()] !== v) problems.push(`header ${h}`);
        if (e.body !== undefined) {
          let got: unknown = r.body; try { if (typeof e.body !== "string") got = JSON.parse(r.body); } catch { /* compared as text */ }
          if (JSON.stringify(got) !== JSON.stringify(e.body)) problems.push(`body ${r.body} != ${typeof e.body === "string" ? e.body : JSON.stringify(e.body)}`);
        } else if (r.body !== "") problems.push("unexpected body");
      }
      pass(label, problems.length === 0, problems.join("; "));
    }
    const recorded = JSON.stringify(app.db.prepare("SELECT input_json, output_json FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all());
    const leaked = (pack.secrets ?? []).filter((s) => recorded.includes(`fake-${s.toLowerCase()}-0123456789`));
    pass("no secret value is ever recorded", leaked.length === 0, "leaked: " + leaked.join(", "));
    pass("the audit chain verifies", app.audit.verify().ok === true, "audit chain broken");
  } catch (e) {
    pass("the mock test ran", false, (e as Error).message);
  } finally {
    try { app?.db.close(); } catch { /* already closed */ }
    server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r()));
    try { rmSync(root, { recursive: true, force: true }); } catch { /* temp dir: best effort */ }
  }
  return { ok: results.every((r) => r.ok), results };
}
