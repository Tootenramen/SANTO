// SEC-16 browser proof (THREAT_MODEL A3): hostile data renders inert in the operator console.
// A real server on temp ports and a temp data dir; hostile strings enter through every surface a sender or an author
// controls (hook name, workflow name, event bodies incl. a text/html body, AI output, approval message, case title,
// case comment, table description and rows). Then real Edge visits every view and detail page and checks, per page:
//   - no injected script ran (window.__xss stays 0), no dialog opened, no CSP violation fired
//     (a violation would mean markup got in and only the CSP stopped it: layer 1 failed even if nothing ran);
//   - no injected active element exists (script without src, iframe, object, embed, on* attributes, javascript: links);
//   - the marker IS visible as text on the pages that show the data (proves the payload was rendered, not dropped).
//   node server/security/xss_e2e.mjs        -> exit 0 GREEN / 1 RED; evidence Saved/screens/xss-<stamp>/ (xss.json + PNGs)
// Dependencies: playwright-core from Mission Control's node_modules (HF_E2E_NODE_MODULES overrides), like web/e2e/run.mjs.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NM = process.env.HF_E2E_NODE_MODULES || join(ROOT, "Tools", "otto_dashboard", "node_modules");
const { chromium } = createRequire(join(NM, "x.js"))("playwright-core");
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = join(ROOT, "Saved", "screens", `xss-${stamp}`);
mkdirSync(OUT, { recursive: true });
const results = { stamp, surfaces: [], pages: [], failed: false };
const log = (...a) => console.log("[xss]", ...a);
const fail = (msg) => { results.failed = true; log("FAIL", msg); };

const M = "HFXSS"; // marker: every payload carries it so the text check can find it
const PAYLOADS = [
  `${M}1<img src=x onerror="window.__xss=(window.__xss||0)+1">`,
  `${M}2<script>window.__xss=(window.__xss||0)+1</script>`,
  `${M}3"><svg onload="window.__xss=(window.__xss||0)+1">`,
  `${M}4</textarea></pre><iframe srcdoc="<script>parent.__xss=1</script>"></iframe>`,
  `javascript:window.__xss=1//${M}5`,
  `${M}6<a href="javascript:window.__xss=1" id="hfx">click</a><style>body{display:none}</style>`,
  `${M}7{{ event.body }}‮gnp.exe<base href="https://evil.example/">`,
];
const P = PAYLOADS.join(" ");

// ---------- server ----------
const data = mkdtempSync(join(tmpdir(), "hf-xss-"));
const ingPort = 48000 + Math.floor(Math.random() * 900), admPort = ingPort + 1;
const srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/main.ts", "--data", data, "--ingress-port", String(ingPort), "--admin-port", String(admPort)], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
  // Hostile test payloads must never reach a real model, local or hosted, whatever this machine has configured.
  env: { ...process.env, SANTO_LABASE_CONFIG: "", SANTO_VERDE_CONFIG: "", SANTO_LABASE_TOKEN: "", SANTO_VERDE_TOKEN: "", ANTHROPIC_API_KEY: "" } });
let srvOut = ""; srv.stdout.on("data", (d) => (srvOut += d)); srv.stderr.on("data", (d) => (srvOut += d));
const base = `http://127.0.0.1:${admPort}`;
let token = "";
async function api(method, path, body) {
  const r = await fetch(base + path, { method, headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { /* not json */ }
  return { status: r.status, json };
}
const surface = (name, status, ok) => { results.surfaces.push({ name, status }); if (!ok) fail(`surface ${name}: HTTP ${status}`); else log("seeded", name, status); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let browser;
try {
  for (let i = 0; i < 100 && !existsSync(join(data, "api.token")); i++) await sleep(150);
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + "/")).ok) break; } catch { /* not yet */ } await sleep(150); }
  token = readFileSync(join(data, "api.token"), "utf8").trim();

  // ---------- seed hostile data through every author/sender-controlled surface ----------
  // Names may be refused by validation; a refusal is fine (it never reaches the UI) and is recorded, then a plain name is used.
  let hk = await api("POST", "/api/hooks", { name: P.slice(0, 120), auth: "none" });
  surface("hook name", hk.status, hk.status === 201 || (hk.status >= 400 && hk.status < 500));
  if (hk.status !== 201) hk = await api("POST", "/api/hooks", { name: "xss hook", auth: "none" });
  const hook = hk.json;
  const wf = { id: "xss-wf", name: P.slice(0, 120), trigger: { hook: hook.id }, steps: [
    { id: "t", type: "ai", instruction: "Triage this event. Reply as JSON with summary, severity.", input: "{{ event.body }}" },
    { id: "ask", type: "approval", message: "Approve {{ event.body.title }}" },
    { id: "kase", type: "case", title: "{{ event.body.title }}", severity: "high", tags: ["xss"] },
    { id: "note", type: "log", message: "{{ event.body.user }}" },
  ] };
  let w = await api("POST", "/api/workflows", wf);
  surface("workflow name", w.status, w.status === 201 || (w.status >= 400 && w.status < 500));
  const wfNameKept = w.status === 201;
  if (w.status !== 201) { w = await api("POST", "/api/workflows", { ...wf, name: "xss workflow" }); surface("workflow (plain name)", w.status, w.status === 201); }
  await api("PATCH", "/api/workflows/xss-wf", { enabled: true });
  const ingress = `http://127.0.0.1:${ingPort}/hook/${hook.id}`;
  const body = { title: P, user: P, summary: P, payloads: PAYLOADS, nested: { [PAYLOADS[0]]: PAYLOADS[1] } };
  for (let i = 0; i < 2; i++) { // two runs: one approved (case), one left pending (approvals inbox)
    const r = await fetch(ingress, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, i }) });
    surface(`json event ${i}`, r.status, r.status === 202);
  }
  const htmlEv = await fetch(ingress, { method: "POST", headers: { "content-type": "text/html" }, body: `<html><body>${P}</body></html>` });
  surface("text/html event", htmlEv.status, htmlEv.status === 202);
  let pending = [];
  for (let i = 0; i < 40 && pending.length < 2; i++) { await sleep(150); pending = (await api("GET", "/api/approvals")).json ?? []; }
  surface("approvals pending", pending.length, pending.length >= 1);
  if (pending[0]) surface("approve first run", (await api("POST", `/api/approvals/${pending[0].id}`, { decision: "approved", note: P.slice(0, 400) })).status, true);
  let cases = [];
  for (let i = 0; i < 40 && !cases.length; i++) { await sleep(150); cases = (await api("GET", "/api/cases")).json ?? []; }
  surface("case from hostile title", cases.length, cases.length >= 1);
  if (cases[0]) surface("case comment", (await api("POST", `/api/cases/${cases[0].id}/comments`, { text: P })).status, true);
  surface("table", (await api("POST", "/api/tables", { name: "xss", description: P.slice(0, 200) })).status, true);
  surface("table rows", (await api("POST", "/api/tables/xss/rows", { rows: [{ key: PAYLOADS[0], value: { v: P } }, { key: "k2", value: P }] })).status, true);
  const events = (await api("GET", "/api/events")).json ?? [];
  const runs = (await api("GET", "/api/runs")).json ?? [];

  // ---------- browser ----------
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => {
    window.__xss = 0; window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sample || ""}`.slice(0, 200)));
  });
  const page = await ctx.newPage();
  const dialogs = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + "/");
  await page.getByLabel("API token").fill(token);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.getByRole("heading", { level: 1 }).waitFor();

  // route -> must the marker be visible as text there?
  const VIEWS = [["home", false], ["approvals", true], ["runs", false], ["cases", true], ["events", false], ["reports", false],
    ["hooks", false], [`hooks/${hook.id}`, false], ["workflows", false], ["workflows/xss-wf", wfNameKept], ["library", false], ["tables", false],
    ["audit", false], ["learn", false], ["access", false], ["settings", false]];
  for (const e of events.slice(0, 3)) VIEWS.push([`events/${e.id}`, true]);
  for (const r of runs.slice(0, 2)) VIEWS.push([`runs/${r.id}`, true]);
  let i = 0;
  const only = process.env.HF_XSS_ONLY ? process.env.HF_XSS_ONLY.split(",") : null; // e.g. HF_XSS_ONLY=tables,audit
  for (const [route, mustShow] of VIEWS) {
    if (only && !only.includes(route)) continue;
    await page.goto(`${base}/#/${route}`);
    // The console holds its live stream (/api/stream) open, so "idle" may never come: without a limit each page waits 30 s.
    await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => {});
    await sleep(600);
    if (route === "cases") { const li = page.locator(".li").first(); if (await li.count()) { await li.click(); await sleep(600); } }
    if (route === "tables") { const t = page.getByText("xss", { exact: true }).first(); if (await t.count()) { await t.click().catch(() => {}); await sleep(600); } }
    const st = await page.evaluate((m) => ({
      xss: window.__xss, csp: window.__csp.slice(),
      active: [...document.querySelectorAll("script:not([src]),iframe,object,embed,base,a[href^='javascript' i],[srcdoc]")].map((e) => e.outerHTML.slice(0, 120))
        .concat([...document.querySelectorAll("*")].flatMap((e) => [...e.attributes].filter((a) => /^on/i.test(a.name)).map((a) => `${e.tagName} ${a.name}`))),
      shown: document.body.innerText.includes(m), bodyVisible: getComputedStyle(document.body).display !== "none",
    }), M);
    const shot = `${String(++i).padStart(2, "0")}-${route.replace(/[^a-z0-9]+/gi, "_")}.png`;
    await page.screenshot({ path: join(OUT, shot), fullPage: true });
    const ok = st.xss === 0 && !st.csp.length && !st.active.length && st.bodyVisible && (!mustShow || st.shown);
    results.pages.push({ route, ok, mustShow, ...st, screenshot: shot });
    if (!ok) fail(`#/${route}: ${JSON.stringify(st)}`); else log("inert", `#/${route}`, st.shown ? "(payload shown as text)" : "");
  }
  if (dialogs.length) fail(`dialogs opened: ${dialogs.join(" | ")}`);
  results.dialogs = dialogs; results.page_errors = errors;
  if (results.pages.some((p) => p.mustShow) && !results.pages.some((p) => p.shown)) fail("the marker was never rendered: the proof proves nothing");
} catch (e) {
  fail(String(e?.stack || e)); results.server = srvOut.slice(-4000);
} finally {
  await browser?.close().catch(() => {});
  srv.kill();
  writeFileSync(join(OUT, "xss.json"), JSON.stringify(results, null, 2));
  try { rmSync(data, { recursive: true, force: true }); } catch { /* windows may hold the db briefly */ }
  console.log(results.failed ? "RED" : "GREEN", `${results.pages.filter((p) => p.ok).length}/${results.pages.length} pages inert, evidence ${OUT}`);
  process.exit(results.failed ? 1 : 0);
}
