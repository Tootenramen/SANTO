// Console e2e + screenshots + axe. Real browser (Edge via playwright-core), real server on temp ports and a temp data dir.
//   node web/e2e/run.mjs            full run: e2e flow, screenshots 1280/375 x light/dark, axe on every page in both themes
// Evidence: Saved/screens/<stamp>/ (PNG per page/size/theme, axe.json, e2e.json). Exit 1 on any e2e failure or axe violation.
// Dependencies: playwright-core and axe-core are borrowed from Mission Control's node_modules (no install in this repo).
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// HF_E2E_NODE_MODULES: run from a git-archive export while borrowing the main checkout's (gitignored) modules
const NM = process.env.HF_E2E_NODE_MODULES || join(ROOT, "Tools", "otto_dashboard", "node_modules");
const require = createRequire(join(NM, "x.js"));
const { chromium } = require("playwright-core");
const AXE = readFileSync(join(NM, "axe-core", "axe.min.js"), "utf8");
// axe reads colours as they are at that instant, and a view or dialog that is still fading in fails contrast on a busy
// machine. Wait for every animation that ends (the endless ones never will; give up after 3 s), then load axe.
const axeReady = async (pg) => {
  await pg.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().endTime === Infinity), null, { timeout: 3000 }).catch(() => {});
  await pg.evaluate(AXE);
};

// the console is served from the committed bundle: refuse to test a stale one
{ const { spawnSync } = await import("node:child_process"); const c = spawnSync(process.execPath, [join(ROOT, "web", "build.mjs"), "--check"], { encoding: "utf8" }); if (c.status !== 0) { console.error(c.stderr || c.stdout); process.exit(1); } }
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = join(ROOT, "Saved", "screens", stamp);
mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log("[e2e]", ...a);
const results = { stamp, checks: [], axe: {}, screens: [], timings: {} };
const check = (name, ok, detail = "") => { results.checks.push({ name, ok, detail }); log(ok ? "PASS" : "FAIL", name, detail); if (!ok) results.failed = true; };

// ---------- server ----------
const data = mkdtempSync(join(tmpdir(), "hf-e2e-"));
// CELIA policy for the agent-gate checks (same shape as the CELIA test fixtures)
writeFileSync(join(data, "celia_policy.json"), JSON.stringify({ version: 1, id: "e2e", maxGrantTtlMs: 3_600_000, rules: [
  { id: "r.read", effect: "allow", actions: ["case.read"], resources: ["cases/*"] },
  { id: "r.isolate", effect: "confirm", actions: ["host.isolate"], resources: ["hosts/*"] },
  { id: "r.no_prod_db", effect: "deny", actions: ["*"], resources: ["db/prod/*"] }] }));
// a second tenant, provisioned the way an operator does it, before the server starts
const { spawnSync: run } = await import("node:child_process");
const prov = run(process.execPath, ["--disable-warning=ExperimentalWarning", "scripts/tenant.ts", "provision", "acme", "--data", data], { cwd: ROOT, encoding: "utf8" });
const acmeToken = (/^token\s+(\S+)/m.exec(prov.stdout || "") || [])[1];
const ingPort = 47000 + Math.floor(Math.random() * 900), admPort = ingPort + 1;
// The server under test must never reach a real model: the built-in offline analyst only, whatever this shell has set.
const hermetic = { ...process.env, SANTO_LABASE_CONFIG: "", SANTO_VERDE_CONFIG: "" };
for (const k of ["SANTO_LABASE_TOKEN", "SANTO_VERDE_TOKEN", "ANTHROPIC_API_KEY"]) delete hermetic[k];
const srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/main.ts", "--data", data, "--ingress-port", String(ingPort), "--admin-port", String(admPort)], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: hermetic });
let srvOut = ""; srv.stdout.on("data", (d) => (srvOut += d)); srv.stderr.on("data", (d) => (srvOut += d));
const base = `http://127.0.0.1:${admPort}`;
async function waitUp() {
  for (let i = 0; i < 100; i++) {
    if (existsSync(join(data, "api.token"))) { try { const r = await fetch(base + "/"); if (r.ok) return; } catch { /* not yet */ } }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start:\n" + srvOut);
}

let browser;
// A bare "null" on screen is a DOM append of a missing value. Payload blocks are excluded: JSON may say null.
const strays = [];
const strayText = async (page, where) => {
  const found = await page.evaluate(() => { const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (["null", "undefined", "false", "NaN", "[object Object]"].includes(n.textContent) && !n.parentElement.closest("pre,textarea,option,script")) out.push(n.textContent + " in " + n.parentElement.tagName + "." + n.parentElement.className); return out; });
  for (const x of found) strays.push(where + ": " + x);
};
try {
  await waitUp();
  const token = readFileSync(join(data, "api.token"), "utf8").trim();
  log("server up", base);
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

  // ---------- the SANTO identity: the jewel greets at sign-in, served here; nothing is fetched from anywhere else ----------
  const offSite = [];
  ctx.on("request", (r) => { const u = r.url(); if (!u.startsWith(base) && !/^(data|blob|about):/.test(u)) offSite.push(u); });
  const axeIds = async (pg) => { await axeReady(pg); return pg.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", "))); };
  for (const [w, hgt] of [[375, 812], [1280, 860], [2560, 1300]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await page.goto(base + "/");
    await page.locator("video.jewel-art").waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForFunction(() => { const v = document.querySelector("video.jewel-art"); return v && v.readyState >= 2 && !v.paused && v.currentTime > 0.4; }, null, { timeout: 8000 }).catch(() => {});
    const seen = await page.evaluate(() => { const v = document.querySelector("video.jewel-art"), em = document.querySelector(".tagline em"), box = v && v.getBoundingClientRect();
      return { playing: !!v && !v.paused && v.readyState >= 2 && v.muted, size: box ? Math.round(box.width) + "x" + Math.round(box.height) : "none", h1: document.querySelector("h1")?.innerText.replace(/\s+/g, " "), wave: em ? em.textContent + "|" + getComputedStyle(em).backgroundImage.slice(0, 15) : "",
        waved: [...document.querySelectorAll("body *")].filter((e) => /linear-gradient\(100deg/.test(getComputedStyle(e).backgroundImage)).length, overflow: document.documentElement.scrollWidth - innerWidth, form: !!document.querySelector("#tok, #lg-name") }; });
    check(`sign-in at ${w}: the jewel film plays, "Light in. Color out." waves on "Color" only, no sideways scroll`, seen.playing && seen.h1 === "Light in. Color out." && seen.wave.startsWith("Color|linear-gradient") && seen.waved === 1 && seen.overflow <= 0 && seen.form, JSON.stringify(seen));
    await page.screenshot({ path: join(OUT, `signin-${w}-dark.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 860 });
  const signinAxe = await axeIds(page);
  check("sign-in: axe 0", signinAxe.length === 0, signinAxe.join(" | "));
  {
    const calm = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
    const q = await calm.newPage();
    await q.goto(base + "/");
    await q.waitForFunction(() => { const i = document.querySelector("img.jewel-art"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
    const still = await q.evaluate(() => ({ videos: document.querySelectorAll("video").length, poster: document.querySelector("img.jewel-art")?.naturalWidth || 0, motion: getComputedStyle(document.querySelector(".tagline em")).animationName }));
    check("sign-in with reduced motion: the still jewel, no film, no colour wave", still.videos === 0 && still.poster > 0 && still.motion === "none", JSON.stringify(still));
    await calm.close();
    // the brand files are decoration: without them the same screen still signs in
    const bare = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const b = await bare.newPage();
    await b.route(/\/brand\//, (r) => r.fulfill({ status: 404, body: "" }));
    await b.goto(base + "/");
    await b.waitForTimeout(900);
    check("sign-in without the brand files: plain ground, the form is there", (await b.locator("#tok").count()) === 1 && (await b.locator(".jewel-art").count()) === 0 && (await b.locator("h1").innerText()).includes("Color"));
    await bare.close();
  }

  // ---------- login ----------
  await page.goto(base + "/");
  await page.getByLabel("API token").fill(token);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.locator(".nav").waitFor({ timeout: 8000 }).catch(() => {});
  check("login with token", (await page.locator(".nav").count()) === 1);
  // first launch: an empty install opens on setup, ANA answers from the records, and Skip leads home for good
  await page.getByTestId("setup-steps").waitFor({ timeout: 8000 }).catch(() => {});
  check("first launch opens guided setup", (await page.getByTestId("setup-steps").locator("li").count()) === 4);
  await page.locator("#ana-btn").click();
  await page.getByTestId("ana").getByText(/automations? switched on/).waitFor({ timeout: 8000 }).catch(() => {});
  const said = await page.getByTestId("ana").innerText();
  check("ANA explains the page and says what SANTO is doing", said.includes("first-time setup") && /automations? switched on/.test(said), said.slice(0, 700).replaceAll("\n", " / "));
  // ANA's memory: only screen names, readable and erasable
  await page.waitForFunction(() => document.activeElement && document.activeElement.closest("[role=dialog]"), null, { timeout: 4000 }).catch(() => {});
  await page.keyboard.press("Escape");
  check("Escape closes ANA", await page.getByTestId("ana").waitFor({ state: "detached", timeout: 4000 }).then(() => true, () => false));
  await page.goto(base + "/#/cases"); await page.getByRole("heading", { level: 1 }).waitFor();
  await page.locator("#ana-btn").click();
  const mem = page.getByTestId("ana-memory");
  await mem.locator("summary").click();
  const kept = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("hf.ana.mem.")).map(([, v]) => v).join(""));
  check("ANA remembers screen names only, and shows them", /cases: opened 1 time/.test(await mem.innerText()) && Object.values(JSON.parse(kept).pages).every((v) => Object.keys(v).join() === "n,last") && Object.keys(JSON.parse(kept)).join() === "pages", kept.slice(0, 200));
  await mem.getByRole("button", { name: "Erase it all" }).click();
  check("erasing ANA's memory empties it", (await mem.innerText()).includes("I remember nothing yet."));
  await page.keyboard.press("Escape");
  await page.goto(base + "/#/setup"); await page.getByTestId("setup-steps").waitFor();
  // the walkthrough goes through the real screens, presses nothing, and closes
  await page.locator("#tour-start").click();
  const tour = page.locator("#tour"), visited = [];
  for (let i = 0; i < 7; i++) {
    await page.waitForTimeout(450);
    visited.push(await page.evaluate(() => location.hash.split("/")[1]));
    await tour.getByRole("button", { name: i === 6 ? "Done" : "Next" }).click();
  }
  check("the walkthrough visits the real screens and closes", visited.join() === "home,hooks,hooks,approvals,cases,audit,home" && (await tour.count()) === 0, visited.join());
  await page.goto(base + "/#/setup"); await page.getByTestId("setup-steps").waitFor();
  await page.getByRole("button", { name: "See Developer Mode" }).click();
  await page.getByRole("heading", { name: "Developer Mode", level: 1 }).waitFor({ timeout: 8000 }).catch(() => {});
  check("Developer Mode says that opening it starts nothing", (await page.locator("#view").innerText()).includes("starts nothing"));
  await page.goto(base + "/#/home");
  await page.locator("[data-posture]").waitFor({ timeout: 8000 }).catch(() => {});
  check("home shows the security posture card to an admin", (await page.locator("[data-posture] h2").textContent().catch(() => "")) === "Security posture");

  await page.locator("[data-testid=light-card]").waitFor({ timeout: 8000 }).catch(() => {});
  check("fresh home offers first light", (await page.locator("[data-testid=light-card] a[href='#/light']").count()) === 1);
  await page.waitForFunction(() => { const v = document.querySelector("[data-testid=light-card] video"); return v && v.readyState >= 2 && v.currentTime > 0.4; }, null, { timeout: 8000 }).catch(() => {});
  check("fresh home greets with the jewel", (await page.locator("[data-testid=light-card] video").count()) === 1);
  await page.screenshot({ path: join(OUT, "fresh-home-1280.png"), fullPage: true });
  const freshAxe = await axeIds(page);
  check("fresh home: axe 0", freshAxe.length === 0, freshAxe.join(" | "));

  // ---------- EXP-5: first-run wizard, timed; no JSON typed anywhere ----------
  const t0 = Date.now();
  await page.getByRole("button", { name: "Connect a tool" }).first().click();
  await page.getByRole("button", { name: "Any tool (JSON)" }).click();
  await page.locator("#wz-name").fill("Acme EDR");
  await page.getByRole("button", { name: "Create hook" }).click();
  await page.locator("[data-testid=listening]").waitFor();
  const curl = await page.locator(".modal pre.code").nth(2).textContent();
  check("wizard shows a signed curl", /x-santo-signature: t=\d+,v1=[0-9a-f]{64}/.test(curl || ""), (curl || "").slice(0, 80));
  // send the signed curl's exact request from Node, to prove the browser-computed signature verifies on the server
  const sig = /x-santo-signature: (t=\d+,v1=[0-9a-f]{64})/.exec(curl)[1];
  const body = /--data-raw '(.*)'$/s.exec(curl)[1];
  const hookUrl = /curl -sS -X POST '([^']+)'/.exec(curl)[1];
  const sent = await fetch(hookUrl, { method: "POST", headers: { "content-type": "application/json", "x-santo-signature": sig }, body });
  check("browser-signed request accepted by ingress", sent.status === 202 || sent.status === 200, "HTTP " + sent.status);
  await page.locator("[data-testid=arrived]").waitFor({ timeout: 10_000 });
  check("event arrives live in the wizard", true, `${Date.now() - t0} ms after start`);
  await page.screenshot({ path: join(OUT, "wizard-arrived-1280-light.png") });
  await strayText(page, "wizard");
  await page.locator("[data-testid=wz-answer]").click();
  await page.locator(".drawer [data-testid=answer]").waitFor({ timeout: 8000 }).catch(() => {});
  const wzAnswer = await page.locator(".drawer [data-testid=answer]").textContent().catch(() => "");
  check("wizard: the first event's answer opens with nothing built", /offline rules/.test(wzAnswer), wzAnswer.slice(0, 160));
  await page.locator(".drawer").getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Automate it" }).click();
  await page.getByRole("radio", { name: /AI triage/ }).click();
  await page.getByRole("button", { name: "Create workflow" }).click();
  await page.locator("[data-testid=wizard-done]").waitFor();
  results.timings.wizard_ms = Date.now() - t0;
  check("wizard: first automation live in under 5 minutes", results.timings.wizard_ms < 300_000, results.timings.wizard_ms + " ms (scripted)");
  await page.screenshot({ path: join(OUT, "wizard-done-1280-light.png") });
  await page.getByRole("button", { name: "Send an event and watch it run" }).click();
  await page.waitForURL(/#\/runs/);

  // ---------- approval with context, then the run view ----------
  await page.goto(base + "/#/approvals");
  await page.locator("[data-approval]").first().waitFor({ timeout: 10_000 });
  check("approval shows what happens next", (await page.locator(".consequence").first().textContent()).includes("Opens a case"));
  const caseLine = await page.locator(".consequence .act", { hasText: "Opens a case" }).first().evaluate((n) => ({ title: n.querySelector("b").textContent, all: n.textContent }));
  check("approval names the case as the engine would open it, not as a template, and marks AI-derived values", /^Opens a case: /.test(caseLine.title) && !caseLine.all.includes("{{") && /severity (low|medium|high|critical)/.test(caseLine.all) && /uses AI output/.test(caseLine.all), JSON.stringify(caseLine).slice(0, 300));
  check("approval shows the AI answer as untrusted", (await page.locator(".approval .untrusted").count()) > 0);
  check("approval never prints a missing value as a word", !/\bundefined\b|\[object Object\]/.test(await page.locator("main").first().innerText()));
  await page.screenshot({ path: join(OUT, "approvals-pending-1280-light.png"), fullPage: true });
  const apTxt = await page.locator(".approval").first().textContent();
  const casesBefore = (await (await fetch(base + "/api/cases?limit=500", { headers: { authorization: "Bearer " + token } })).json()).length;
  check("approval says how to undo and that nothing has happened yet", /To undo:/.test(apTxt) && /Nothing here has happened yet/.test(apTxt) && casesBefore === 0, "cases before the click: " + casesBefore);
  {
    await page.locator("[data-testid=explain-approval]").first().click();
    const walk = page.getByTestId("ana-walk");
    await walk.waitFor({ timeout: 8000 }).catch(() => {});
    const t = await walk.innerText().catch(() => "");
    const acts = await page.getByTestId("ana").getByRole("button", { name: /approve|reject/i }).count();
    check("ANA walks through a waiting decision: both outcomes, what is not known, and no way to decide from there", /If you approve/i.test(t) && /Opens a case/.test(t) && /Nothing after this step runs/.test(t) && /I have not checked the target/.test(t) && !t.includes("{{") && acts === 0, t.replace(/\s+/g, " ").slice(0, 300));
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(OUT, "ana-approval-1280.png") });
    await strayText(page, "ana approval");
    await page.keyboard.press("Escape");
    await walk.waitFor({ state: "detached", timeout: 4000 }).catch(() => {});
  }
  await page.getByRole("button", { name: /^Approve as/ }).first().click();
  await page.waitForFunction(() => !document.querySelector("[data-approval]"), null, { timeout: 10_000 });
  const casesAfter = (await (await fetch(base + "/api/cases?limit=500", { headers: { authorization: "Bearer " + token } })).json()).length;
  check("the action happened only after the click", casesAfter === 1, "cases after: " + casesAfter);
  await page.goto(base + "/#/runs");
  await page.locator("table a.mono").first().click();
  await page.locator(".timeline").waitFor();
  const tl = await page.locator(".timeline").textContent();
  check("run view: untrusted AI block + approval + case", (await page.locator(".tl .untrusted").count()) === 1 && /Approved by/.test(tl) && /Opened case/.test(tl));
  const runHere = /#\/runs\/(run_[a-f0-9]+)/.exec(page.url())[1];
  if ((await fetch(`${base}/api/runs/${runHere}/explain`, { headers: { authorization: "Bearer " + token } })).status === 404) log("NOTE explainer check skipped: this server has no /api/runs/:id/explain");
  else {
    await page.locator("[data-testid=run-explain] summary").click();
    const ex = await page.locator("[data-testid=run-explain]").textContent();
    check("run view: deterministic explainer with citations", /no AI involved/.test(ex) && (await page.locator("[data-testid=run-explain] .cites .b").count()) > 0, ex.slice(0, 120));
  }
  await page.goto(base + "/#/cases");
  await page.locator(".li").first().waitFor({ timeout: 5000 }).catch(() => {});
  check("case opened from the approved run", (await page.locator(".li").count()) >= 1);

  // ---------- EXP-6: the live pill reports the SSE stream (not the polling fallback) ----------
  const streaming = await page.waitForFunction(() => /streaming/.test(document.querySelector("#live-pill")?.title || ""), null, { timeout: 8000 }).then(() => true, () => false);
  check("live updates arrive over /api/stream", streaming);

  // ---------- EXP-3: case drawer: status, comment, evidence on the timeline ----------
  await page.locator(".li").first().click();
  await page.locator("#case-status").selectOption("triage");
  await page.getByText(/Status open → triage/).waitFor({ timeout: 8000 }); // the drawer reopens with the new timeline
  await page.locator("#case-comment").fill("Checked with the user: travel was real.");
  await page.getByRole("button", { name: "Add comment" }).click();
  await page.getByText("Checked with the user: travel was real.").waitFor({ timeout: 8000 });
  const evId = (await (await fetch(base + "/api/events?limit=1", { headers: { authorization: "Bearer " + token } })).json())[0].id;
  await page.getByText("Evidence, links and merge").click();
  await page.locator("#case-ev").fill(evId);
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByText(/Evidence attached: event evt_/).waitFor({ timeout: 8000 });
  const ctl = await page.locator(".drawer .timeline").textContent();
  check("case timeline: status, comment, evidence", /Status open → triage/.test(ctl) && /travel was real/.test(ctl) && /Evidence attached/.test(ctl), ctl.slice(0, 160));
  await page.screenshot({ path: join(OUT, "case-drawer-1280-light.png") });
  await strayText(page, "case drawer");
  {
    await page.locator("[data-testid=explain-case]").click();
    const walk = page.getByTestId("ana-walk");
    await walk.getByText(/On the event behind this case|I could not read the event/).waitFor({ timeout: 8000 }).catch(() => {});
    const t = await walk.innerText().catch(() => "");
    check("ANA walks through a case from its records: who opened it, what to check, what is unknown; notes are not repeated as her words", /An automation opened it/.test(t) && /On the event behind this case/.test(t) && /Whether the problem is over/.test(t) && !/travel was real/.test(t), t.replace(/\s+/g, " ").slice(0, 400));
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(OUT, "ana-case-1280.png") });
    await strayText(page, "ana case");
    await page.keyboard.press("Escape");
    await walk.waitFor({ state: "detached", timeout: 4000 }).catch(() => {});
    check("closing ANA leaves the case open underneath", (await page.locator("#case-brief").count()) === 1);
  }
  await page.locator("#case-brief").click();
  await page.locator("[data-testid=brief]").waitFor({ timeout: 8000 }).catch(() => {});
  const brief = await page.locator("[data-testid=brief]").innerText().catch(() => "");
  check("case handover brief: state, what people did, open questions, no model", /Case brief:/.test(brief) && /What people did:/.test(brief) && /Open questions:/.test(brief) && /no model/.test(brief), brief.replace(/\s+/g, " ").slice(0, 140));
  await page.screenshot({ path: join(OUT, "case-brief-1280-light.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // ---------- EXP-4: lab 1 completes through the UI ----------
  await page.goto(base + "/#/learn");
  await page.getByRole("button", { name: "Open the hook and read its learned fields" }).click();
  await page.waitForURL(/#\/hooks\/hk_/);
  await page.goto(base + "/#/learn");
  await page.locator(".lesson").first().waitFor();
  // the earlier Learn view can still be on screen while this one loads: wait for the new badge
  await page.locator(".lesson").first().locator(".b").getByText("3/3").waitFor({ timeout: 8000 }).catch(() => {});
  const lab1 = await page.locator(".lesson").first().locator(".b").textContent();
  check("lab 1 completes (3/3)", lab1 === "3/3", lab1);

  // ---------- EXP-1: build a workflow in the visual builder, no JSON typed ----------
  await page.goto(base + "/#/workflows/new");
  await page.locator("#wf-name").fill("Escalate criticals");
  await page.getByRole("button", { name: "Add condition" }).click();
  await page.getByLabel("Field").selectOption("event.body.severity");
  await page.getByLabel("Value").fill("critical");
  await page.locator("#add-step").click();
  await page.getByRole("button", { name: /Ask AI/ }).click();
  await page.locator("#add-step").click();
  await page.getByRole("button", { name: /Call an API/ }).click();
  await page.locator("#st-url").fill("https://chat.example.com/post");
  await page.getByRole("button", { name: "Add to Body fields (sent as JSON)", exact: true }).click();
  await page.getByLabel("Body fields (sent as JSON) 1 name").fill("text");
  await page.locator(".inspector .picker").count(); // pickers are collapsed
  const bodyVal = page.getByLabel("Body fields (sent as JSON) 1 value");
  await bodyVal.click();
  await page.locator(".inspector .stack:has(> input[aria-label='Body fields (sent as JSON) 1 value']) button:has-text('Insert field')").click();
  await page.locator(".inspector .picker button", { hasText: "steps.ask-ai.output.json.summary" }).click();
  check("field picker inserts a template", (await bodyVal.inputValue()) === "{{ steps.ask-ai.output.json.summary }}", await bodyVal.inputValue());
  const issue = await page.locator(".node .issue").first().textContent().catch(() => "");
  check("builder flags AI data sent without approval", /without a human approval/.test(issue || ""), issue);
  await page.screenshot({ path: join(OUT, "builder-taint-lint-1280-light.png"), fullPage: true });
  await strayText(page, "builder http step");
  await page.getByRole("button", { name: "Add an approval before it" }).click();
  check("one-click fix clears the issue", (await page.locator(".node .issue:not(.w)").count()) === 0);
  await page.locator(".node.t-trigger .node-h").click();
  await page.locator("#wf-egress-limit").click();
  check("builder limits HTTP steps to the hosts they already name in one click", (await page.locator("[data-egress] .chips").innerText()).trim() === "chat.example.com" && (await page.locator("#wf-egress-limit").count()) === 0);
  await page.screenshot({ path: join(OUT, "builder-egress-1280-light.png"), fullPage: true });
  await page.locator("#wf-save").click();
  await page.waitForURL(/#\/workflows\/escalate-criticals$/);
  const saved = await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json();
  const wf = saved.find((w) => w.id === "escalate-criticals");
  check("the saved workflow carries the egress allowlist", JSON.stringify(wf?.workflow.egress) === JSON.stringify({ allow: ["chat.example.com"] }), JSON.stringify(wf?.workflow.egress));
  check("builder saved a valid workflow", !!wf && wf.workflow.trigger.when === "event.body.severity == 'critical'" && wf.workflow.steps.map((s) => s.type).join(",") === "ai,approval,http", wf ? JSON.stringify(wf.workflow.steps.map((s) => s.type)) : "missing");

  // ---------- CORE-2 dry-run from the builder: simulate on a stored event, nothing sent ----------
  await page.locator("#wf-dry").click();
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.locator(".modal .okline, .modal .warnline").first().waitFor({ timeout: 10_000 });
  const dr = await page.locator(".modal [role=status]").textContent();
  check("dry-run simulates without side effects", /Outcome:/.test(dr) && /Nothing was sent/.test(dr), dr.slice(0, 120));
  await page.screenshot({ path: join(OUT, "builder-dryrun-1280-light.png") });
  await page.keyboard.press("Escape");

  // ---------- EXP-1: a pack action step, built from the pack's input schema (no JSON typed) ----------
  await page.goto(base + "/#/workflows/new");
  await page.waitForFunction(() => { const n = document.querySelector("#wf-name"); return n && n.value === ""; }); // the previous builder page is replaced before we type
  await page.locator("#wf-name").fill("Tell the SOC channel");
  await page.locator("#add-step").click();
  await page.getByRole("button", { name: /Run a pack action/ }).click();
  await page.locator("#st-pack").selectOption("slack");
  await page.locator("#st-action").selectOption("post_message");
  const actBefore = await page.locator(".node .issue:not(.w)").allTextContents();
  await page.locator("#st-in-channel").fill("#soc");
  await page.locator("#st-in-text").fill("New event {{ event.id }}");
  const actAfter = await page.locator(".node .issue:not(.w)").count();
  check("action step: required pack inputs are linted, then clear", actBefore.some((t) => /Fill in "channel"/.test(t)) && actAfter === 0, actBefore.join(" | ").slice(0, 120));
  await page.screenshot({ path: join(OUT, "builder-action-1280-light.png"), fullPage: true });
  await page.locator("#wf-save").click();
  await page.waitForURL(/#\/workflows\/tell-the-soc-channel$/, { timeout: 8000 }).catch(() => {});
  const offModal = await page.locator(".modal", { hasText: "switched off" }).first().waitFor({ timeout: 4000 }).then(() => 1, () => 0); // unconfigured pack: saved but kept off, checklist shown
  // Escape only works with focus inside the overlay, so close with its own Close button
  await page.goto(base + "/#/workflows");
  for (let i = 0; i < 4 && (await page.locator(".scrim").count()); i++) { await page.locator(".scrim [aria-label=Close]").first().click({ timeout: 2000 }).catch(() => {}); await page.locator(".scrim").first().waitFor({ state: "detached", timeout: 2000 }).catch(() => {}); }
  const aw = (await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json()).find((w) => w.id === "tell-the-soc-channel");
  const st = aw && aw.workflow.steps[0];
  check("builder saved a pack action step", !!st && st.type === "action" && st.action === "slack.post_message" && st.input.channel === "#soc", st ? JSON.stringify(st).slice(0, 120) : "missing");

  // ---------- EXP-9: a public form on a hook, built without JSON ----------
  await fetch(base + "/api/hooks", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ name: "Public report form", auth: "none" }) });
  await page.goto(base + "/#/hooks"); await page.reload(); // the console caches the hook list
  const formHook = (await (await fetch(base + "/api/hooks", { headers: { authorization: "Bearer " + token } })).json()).find((k) => k.auth === "none" || k.auth === "bearer");
  if (formHook) {
    await page.goto(base + "/#/hooks/" + formHook.id);
    await page.locator("#hf-title").fill("Report a suspicious email");
    await page.locator("#hf-save").click();
    await page.locator("[data-testid=hook-form] .copy, [data-testid=hook-form] pre").first().waitFor({ timeout: 8000 }).catch(() => {});
    const fh = (await (await fetch(base + "/api/hooks", { headers: { authorization: "Bearer " + token } })).json()).find((k) => k.id === formHook.id);
    check("hook form saved from the console (no JSON typed)", !!fh.form && fh.form.title === "Report a suspicious email" && fh.form.schema.required[0] === "email", JSON.stringify(fh.form).slice(0, 120));
    // a form set through the API says more than the console shows: saving it again from the console keeps all of it
    const rich = { type: "object", required: ["severity"], properties: { severity: { type: "string", enum: ["low", "high"], title: "How bad" }, contact: { type: "string", format: "email", maxLength: 120 } } };
    await fetch(base + "/api/hooks/" + formHook.id, { method: "PATCH", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ form: { title: "Rich form", description: "", schema: rich } }) });
    await page.goto(base + "/#/hooks/" + formHook.id); await page.reload();
    const shownChoices = await page.locator("[data-testid=hook-form]").textContent();
    await page.locator("#hf-title").fill("Rich form, renamed");
    await page.locator("#hf-save").click();
    let again;
    for (let i = 0; i < 40 && !(again && again.title === "Rich form, renamed"); i++) { await page.waitForTimeout(150); again = (await (await fetch(base + "/api/hooks", { headers: { authorization: "Bearer " + token } })).json()).find((k) => k.id === formHook.id).form; }
    check("hook form: re-saving keeps choices, limits and titles it does not edit", !!again && again.title === "Rich form, renamed" && JSON.stringify(again.schema.properties) === JSON.stringify(rich.properties) && /Limited to: low, high/.test(shownChoices), JSON.stringify(again).slice(0, 200));
  } else log("NOTE hook form check skipped: no none/bearer hook in this run");
  // ---------- EXP-9: an ask step (form link) and a wait on it, with the lint that nobody has the link yet ----------
  await page.goto(base + "/#/workflows/new");
  await page.waitForFunction(() => { const n = document.querySelector("#wf-name"); return n && n.value === ""; });
  await page.locator("#wf-name").fill("Ask the user");
  await page.locator("#wf-lim-run").fill("30");
  await page.locator("#wf-lim-on").selectOption("pause");
  check("limits editor: runs per minute reveals the on-limit choice", (await page.locator("#wf-lim-on").inputValue()) === "pause" && (await page.locator("#wf-lim-run").inputValue()) === "30");
  await page.locator("#add-step").click();
  await page.getByRole("button", { name: /Ask a person outside/ }).click();
  await page.locator("#add-step").click();
  await page.getByRole("button", { name: /^Wait/ }).click();
  await page.locator("#st-wmode").selectOption("form");
  const waitIssues = (await page.locator(".node .issue:not(.w)").allTextContents()).join(" | ");
  check("wait-on-form lints that the link has not been sent", /Nobody has the link yet/.test(waitIssues), waitIssues.slice(0, 140));
  await page.screenshot({ path: join(OUT, "builder-ask-wait-1280-light.png"), fullPage: true });
  // finish it the way the lint asks: send the link before the wait, then save what the builder made
  await page.getByRole("button", { name: "Add a step at position 2" }).click();
  await page.getByRole("button", { name: /^Call an API/ }).click();
  const askId = await page.locator(".node.t-ask").getAttribute("data-step");
  await page.locator("#st-url").fill(`https://chat.example.com/notify?link={{ urlencode(steps.${askId}.output.url) }}`);
  // with its last field removed the builder says so, instead of letting the server refuse the save
  await page.locator(".node.t-ask .node-h").click();
  await page.getByRole("button", { name: "Remove field 1" }).click();
  const bare = (await page.locator(".node .issue:not(.w)").allTextContents()).join(" | ");
  check("builder: an ask with no field is flagged before saving", /at least one field/.test(bare), bare.slice(0, 160));
  await page.getByRole("button", { name: "Add a field" }).click();
  await page.getByRole("textbox", { name: "Field 1 name" }).fill("Was it you");
  check("builder: a field name that would be left out says so on the row", /Left out/.test(await page.locator("[data-testid=field-name-problem]").first().textContent()));
  await page.getByRole("textbox", { name: "Field 1 name" }).fill("was_it_you");
  await page.getByRole("combobox", { name: "Field 1 type" }).selectOption("enum");
  const noChoices = (await page.locator(".node .issue:not(.w)").allTextContents()).join(" | ");
  check("builder: a choice list with no choices is flagged before saving", /with no choices/.test(noChoices), noChoices.slice(0, 200));
  await page.getByRole("combobox", { name: "Field 1 type" }).selectOption("string");
  const left = (await page.locator(".node .issue:not(.w)").allTextContents()).join(" | ");
  await page.locator("#wf-save").click();
  let made;
  for (let i = 0; i < 40 && !made; i++) { await page.waitForTimeout(150); made = (await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json()).find((w) => w.name === "Ask the user"); }
  const kinds = made ? made.workflow.steps.map((x) => x.type).join(">") : "";
  const waits = made && made.workflow.steps.find((x) => x.type === "wait");
  check("builder: a workflow that asks a person and waits for the answer saves, with no JSON typed", kinds === "ask>http>wait" && !!waits && waits.task === `{{ steps.${askId}.output.task_id }}`, `${kinds || "not saved: " + (await page.locator(".errlist li").allTextContents()).join(" | ").slice(0, 400)} ${left.slice(0, 200)}`);
  await page.keyboard.press("Escape"); // a "saved but not ready" dialog would outlive the next navigation
  // ---------- the other step types, built and saved from the console ----------
  const auth = { authorization: "Bearer " + token };
  const packs = await (await fetch(base + "/api/packs", { headers: auth })).json();
  const plain = (Array.isArray(packs) ? packs : packs.packs || []).flatMap((k) => Object.entries(k.actions).map(([n, a]) => ({ k, n, a })))
    .find((x) => !x.a.requires_approval && Object.keys((x.a.input_schema || {}).properties || {}).length && ((x.a.input_schema || {}).required || []).every((r) => { const q = x.a.input_schema.properties[r]; return q.type === "string" && !q.enum; }) && ((x.a.input_schema || {}).required || []).length);
  // an approval gets no "continue if this step fails" switch: the server never lets a run past one
  await page.goto(base + "/#/workflows/new"); await page.reload();
  await page.waitForFunction(() => { const n = document.querySelector("#wf-name"); return n && n.value === ""; });
  await page.locator("#add-step").click(); await page.getByRole("button", { name: /^Ask a human/ }).click();
  await page.getByText("Conditions and error handling").click();
  const onApproval = await page.getByTestId("approval-on-error").innerText({ timeout: 4000 }).catch(() => "");
  check("builder: an approval is not offered \"continue if this step fails\"", /the run stops/.test(onApproval) && (await page.getByRole("switch", { name: "Continue on error" }).count()) === 0, onApproval);
  await page.goto(base + "/#/workflows/new"); await page.reload();
  await page.waitForFunction(() => { const n = document.querySelector("#wf-name"); return n && n.value === ""; });
  await page.locator("#wf-name").fill("Every other step");
  const addStep = async (name) => { await page.locator("#add-step").click(); await page.getByRole("button", { name }).click(); };
  await addStep(/^Ask AI/);
  await page.locator("#st-instr").fill("Say what happened. Reply as JSON with summary.");
  await page.locator("#st-keys").fill("summary");
  await addStep(/^Remember values/);
  await page.getByRole("button", { name: "Add to Values" }).click();
  await page.getByRole("textbox", { name: "Values 1 name" }).fill("who");
  await page.getByRole("textbox", { name: "Values 1 value" }).fill("{{ event.body.user }}");
  await addStep(/^Write a log line/);
  await page.locator("#st-msg").fill("Seen {{ vars.who }}");
  await page.getByText("Conditions and error handling").click();
  await page.getByRole("button", { name: "Add condition" }).click();
  await page.getByRole("combobox", { name: "Comparison" }).selectOption("exists");
  await page.getByRole("switch", { name: "Continue on error" }).click();
  await page.getByRole("switch", { name: "Still mark the run failed" }).click();
  await page.getByTestId("fail-at-end").scrollIntoViewIfNeeded();
  await page.locator(".inspector").screenshot({ path: join(OUT, "builder-fail-at-end-1280-light.png") });
  await addStep(/^Open a case/);
  await page.locator("#st-title").fill("Look at {{ vars.who }}");
  await page.locator("#st-sev").selectOption("high");
  await page.locator("#st-tags").fill("e2e, builder");
  await addStep(/^Call an API/);
  await page.locator("#st-method").selectOption("PUT");
  await page.locator("#st-url").fill("https://tickets.example.com/items");
  await page.getByRole("button", { name: "Add to Headers" }).click();
  await page.getByRole("textbox", { name: "Headers 1 name" }).fill("x-source");
  await page.getByRole("textbox", { name: "Headers 1 value" }).fill("console");
  await page.getByRole("button", { name: "Add to Body fields (sent as JSON)" }).click();
  await page.getByRole("textbox", { name: "Body fields (sent as JSON) 1 name" }).fill("user");
  await page.getByRole("textbox", { name: "Body fields (sent as JSON) 1 value" }).fill("{{ vars.who }}");
  if (plain) {
    await addStep(/^Run a pack action/);
    await page.locator("#st-pack").selectOption(plain.k.id);
    await page.locator("#st-action").selectOption(plain.n);
    for (const r of plain.a.input_schema.required) await page.locator("#st-in-" + r).fill("sample");
  } else log("NOTE pack action step skipped: no loaded action takes only text without an approval");
  const stepIssues = (await page.locator(".node .issue:not(.w)").allTextContents()).join(" | ");
  await page.screenshot({ path: join(OUT, "builder-every-step-1280-light.png"), fullPage: true });
  await page.locator("#wf-save").click();
  let all;
  for (let i = 0; i < 40 && !all; i++) { await page.waitForTimeout(150); all = (await (await fetch(base + "/api/workflows", { headers: auth })).json()).find((w) => w.name === "Every other step"); }
  // it exists only to be read back: switched off so no later event in this run reaches its HTTP or pack step
  if (all) await fetch(base + "/api/workflows/" + all.id, { method: "PATCH", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ enabled: false }) });
  const by = (t) => (all ? all.workflow.steps.find((x) => x.type === t) : null) || {};
  const want = plain ? "ai>set>log>case>http>action" : "ai>set>log>case>http";
  const got = all ? all.workflow.steps.map((x) => x.type).join(">") : "";
  check("builder: every other step type saves from the console", got === want, got || "not saved: " + stepIssues + " " + (await page.locator(".errlist li").allTextContents()).join(" | "));
  check("builder: \"still mark the run failed\" is saved with \"continue\"", by("log").fail_at_end === true && by("log").continue_on_error === true, JSON.stringify(by("log")).slice(0, 200));
  check("builder: what was typed is what was saved", by("ai").expect_keys?.join() === "summary" && by("set").vars?.who === "{{ event.body.user }}" && /^exists\(/.test(by("log").when || "") && by("log").continue_on_error === true
    && by("case").severity === "high" && by("case").tags?.join() === "e2e,builder" && by("http").method === "PUT" && by("http").headers?.["x-source"] === "console" && by("http").body?.user === "{{ vars.who }}"
    && (!plain || (by("action").action === plain.k.id + "." + plain.n && plain.a.input_schema.required.every((r) => by("action").input?.[r] === "sample"))), JSON.stringify(all?.workflow.steps).slice(0, 600));
  // the "saved, switched off" dialog opens after the save answers, which can be after the workflow is already readable;
  // a reload is the sure way to leave no dialog over the next block
  await page.waitForTimeout(800);
  await page.goto(base + "/#/workflows"); await page.reload();
  // ---------- AI-5 in the console: describe -> draft saved OFF -> enabling shows every destination first ----------
  await page.goto(base + "/#/workflows");
  await page.locator("#wf-ai-draft").click();
  await page.locator("#ad-text").fill("When a critical alert arrives, summarize it with AI, ask an analyst, then post the summary to chat.");
  await page.getByRole("button", { name: "Draft it" }).click();
  await page.getByText(/Saved switched OFF/).waitFor({ timeout: 15_000 });
  const drafts = (await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json()).filter((w) => w.id.startsWith("draft-"));
  check("AI draft saved switched off", drafts.length === 1 && !drafts[0].enabled, drafts.map((w) => w.id + ":" + w.enabled).join(","));
  await page.keyboard.press("Escape");
  await page.goto(base + "/#/workflows");
  await page.getByRole("switch", { name: `Workflow ${drafts[0].name} enabled` }).click();
  await page.locator("#rv-enable").waitFor();
  const gated = await page.locator("#rv-enable").isDisabled();
  const reviewText = await page.locator(".modal").textContent();
  await page.screenshot({ path: join(OUT, "draft-review-1280-light.png") });
  await page.locator(".modal").getByRole("button", { name: "Cancel" }).click();
  const still = (await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json()).find((w) => w.id === drafts[0].id);
  check("enabling an AI draft first shows its destinations; cancel keeps it off", gated && /AI chose these destinations/.test(reviewText) && !still.enabled, reviewText.slice(0, 120));

  // ---------- palette ----------
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: /Search commands/ }).fill("approv");
  check("command palette filters", (await page.locator(".palette li[role=option]").count()) >= 1);
  await page.screenshot({ path: join(OUT, "palette-1280-light.png") });
  await page.keyboard.press("Escape");

  // ---------- EXP-4 / PAR-11: playbook gallery from the server catalog: try on a fixture, install switched off ----------
  const tplRes = await fetch(base + "/api/templates", { headers: { authorization: "Bearer " + token } });
  if (tplRes.status === 404) log("NOTE gallery checks skipped: this server has no /api/templates");
  else {
    const cat = await tplRes.json();
    await page.goto(base + "/#/library");
    await page.locator("[data-template]").first().waitFor({ timeout: 8000 });
    const shown = await page.locator("[data-template]").count();
    check("gallery lists the server catalog", shown === cat.templates.length && shown >= 30, shown + " cards / " + cat.templates.length);
    await page.locator("#tpl-q").fill("T1078");
    const filtered = await page.locator("[data-template]").count();
    check("gallery filters by ATT&CK technique", filtered > 0 && filtered < shown, filtered + " match T1078");
    await page.locator("#tpl-q").fill("");
    const pick = cat.templates.find((t) => !t.readiness.ready) || cat.templates[0];
    await page.getByRole("button", { name: "Try " + pick.title, exact: true }).click();
    await page.locator("#tt-run").click();
    await page.locator(".modal .okline, .modal .warnline").first().waitFor({ timeout: 10_000 });
    const tried = await page.locator(".modal [role=status]").textContent();
    check("try a template on its fixture: simulated, nothing sent", /Outcome:/.test(tried) && /Nothing was sent/.test(tried), tried.slice(0, 100));
    await page.screenshot({ path: join(OUT, "gallery-try-1280-light.png") });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Install " + pick.title, exact: true }).click();
    await page.getByRole("button", { name: "Install (switched off)" }).click();
    await page.getByText(/switched OFF/).waitFor({ timeout: 8000 });
    const items = await page.locator(".modal .checklist li, .modal .okline").count();
    await page.screenshot({ path: join(OUT, "gallery-installed-1280-light.png") });
    await page.keyboard.press("Escape");
    const inst = (await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json()).find((w) => w.id === pick.id);
    check("install from the gallery: saved disabled, checklist shown", !!inst && !inst.enabled && items >= 1, pick.id + " enabled=" + (inst && inst.enabled) + " checklist=" + items);
    // first run: a playbook with nothing left to configure can be switched on from the same dialog, after saying what it does
    const easy = cat.templates.find((t) => t.readiness.ready && t.id !== pick.id);
    if (!easy) log("NOTE first-run check skipped: no playbook is ready without configuration");
    else {
      await page.reload();
      await page.getByRole("button", { name: "Install " + easy.title, exact: true }).click();
      await page.getByRole("button", { name: "Install (switched off)" }).click();
      await page.locator("#ti-on").waitFor({ timeout: 8000 }).catch(() => {});
      const will = await page.locator("[data-testid=first-run-will]").innerText().catch(() => "");
      const state = async () => (await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json()).find((w) => w.id === easy.id);
      const before = await state();
      check("first run: says what each event will do, and stays off until pressed", /each matching event does this/i.test(will) && !!before && !before.enabled, easy.id + " " + will.replace(/\s+/g, " ").slice(0, 140));
      await page.screenshot({ path: join(OUT, "gallery-first-run-1280-light.png") });
      await page.locator("#ti-on").click().catch(() => {});
      await page.getByText("It is on.", { exact: false }).waitFor({ timeout: 8000 }).catch(() => {});
      const after = await state();
      check("first run: one press turns it on, and the dialog says so", !!after && !!after.enabled && (await page.locator("[data-testid=first-run]").innerText().catch(() => "")).includes("It is on."), easy.id + " enabled=" + (after && after.enabled));
      await strayText(page, "first run");
    }
  }

  // ---------- POWER: switching on a chat-built draft goes through the same destinations review ----------
  await page.goto(base + "/#/power");
  await page.reload(); // the gallery's install dialog is still open: a hash change does not close it
  await page.locator("#pw-hook").selectOption(/hook\/(hk_[a-z0-9]+)/.exec(hookUrl)[1]);
  await page.locator("#pw-in").fill("When an alert arrives, summarize it with AI, ask an analyst, then open a case.");
  await page.locator("#pw-send").click();
  await page.locator("#pw-test").waitFor({ timeout: 15_000 });
  await page.locator("#pw-test").click();
  await page.waitForFunction(() => { const c = document.querySelector("#pw-rev"); return c && !c.disabled; }, null, { timeout: 15_000 }).catch(() => {});
  await page.locator("#pw-rev").check();
  await page.locator("#pw-live").click();
  await page.locator("#rv-enable").waitFor({ timeout: 8000 }).catch(() => {});
  const pwGate = (await page.locator("#rv-enable").count()) === 1 && (await page.locator("#rv-enable").isDisabled());
  await page.locator(".modal").getByRole("button", { name: "Cancel" }).click().catch(() => {});
  const pwOn = (await (await fetch(base + "/api/workflows", { headers: { authorization: "Bearer " + token } })).json()).filter((w) => w.id.startsWith("draft-") && w.enabled);
  check("POWER shows the destinations review before switching a draft on; cancel keeps it off", pwGate && pwOn.length === 0, "gate " + pwGate + " enabled " + pwOn.length);

  // ---------- AI surfaces: rationale on the approval, second reading / scope / replay on the run (mock pack: SIMULATED) ----------
  const jh = { authorization: "Bearer " + token, "content-type": "application/json" };
  const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: jh, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const mock = { id: "e2e_lab", name: "E2E lab (simulated)", version: "1.0.0", description: "Mock EDR for console checks. Nothing is ever sent.", egress_hosts: ["lab.example.com"],
    config: { base_url: "https://lab.example.com" }, config_schema: { type: "object", properties: { base_url: { type: "string", format: "uri" } }, required: ["base_url"] },
    actions: { isolate_host: { title: "Isolate host", requires_approval: true, input_schema: { type: "object", required: ["ip"], properties: { ip: { type: "string", format: "ipv4" } } }, http: { method: "POST", url: "{{ config.base_url }}/isolate", body: { ip: "{{ input.ip }}" } } } } };
  const packed = await call("POST", "/api/packs/install", { pack: mock });
  const agHook = (await call("POST", "/api/hooks", { name: "E2E agent alerts", auth: "none" })).body;
  const agSaved = await call("POST", "/api/workflows", { id: "e2e-agent", name: "E2E agent investigation", trigger: { hook: agHook.id, when: "exists(event.body.alert)" }, steps: [
    { id: "investigate", type: "agent", goal: "Investigate the alert.", tools: [{ builtin: "santo.related_events" }, { action: "e2e_lab.isolate_host" }], max_steps: 6 },
    { id: "ok", type: "approval", message: "Isolate the host?" },
    { id: "isolate", type: "action", action: "e2e_lab.isolate_host", input: { ip: "{{ steps.investigate.output.proposed_actions[0].args.ip }}" } }] });
  await call("POST", `/api/hooks/${agHook.id}/test`, { body: { note: "seen 203.0.113.77 yesterday" } });
  await call("POST", `/api/hooks/${agHook.id}/test`, { body: { alert: "ransomware beacon to command-and-control", src_ip: "203.0.113.77" } });
  let agAp;
  for (let i = 0; i < 40 && !agAp; i++) { await page.waitForTimeout(150); agAp = (await call("GET", "/api/approvals")).body.find((a) => a.message === "Isolate the host?"); }
  check("agent fixture waits for a person", !!agAp, `pack ${packed.status} workflow ${agSaved.status} ${JSON.stringify(agSaved.body).slice(0, 200)}`);
  const agentRunId = agAp?.run_id;
  // an HTTP step's body is what leaves: the approver reads it, with the stored secret masked
  {
    await call("POST", "/api/secrets", { name: "E2E_BODY", value: "fake-e2e-secret-value-0000" });
    const bh = (await call("POST", "/api/hooks", { name: "E2E body preview", auth: "none" })).body;
    const bs = await call("POST", "/api/workflows", { id: "e2e-body", name: "E2E body preview", trigger: { hook: bh.id }, steps: [
      { id: "ok", type: "approval", message: "Send the block request?" },
      { id: "send", type: "http", method: "POST", url: "https://lab.example.com/block", body: { host: "{{ event.body.host }}", key: "{{ secrets.E2E_BODY }}" } }] });
    await call("POST", `/api/hooks/${bh.id}/test`, { body: { host: "web-07.example.com" } });
    let ap;
    for (let i = 0; i < 40 && !ap; i++) { await page.waitForTimeout(150); ap = (await call("GET", "/api/approvals")).body.find((a) => a.message === "Send the block request?"); }
    let shownBody = "", whole = "";
    if (ap) {
      await page.goto(base + "/#/approvals"); await page.reload();
      const c = page.locator(`[data-approval="${ap.id}"]`);
      await c.locator("[data-testid=preview-requests] summary").click({ timeout: 8000 }).catch(() => {});
      shownBody = await c.locator("[data-testid=preview-body]").innerText({ timeout: 4000 }).catch(() => "");
      whole = await c.innerText().catch(() => "");
      await c.screenshot({ path: join(OUT, "approval-body-1280-light.png") }).catch(() => {});
      await call("POST", "/api/approvals/" + ap.id, { decision: "rejected", note: "e2e: nothing is sent" });
    }
    check("approval shows the request body with the secret masked", /web-07\.example\.com/.test(shownBody) && shownBody.includes("***") && !whole.includes("fake-e2e-secret"), `workflow ${bs.status} ${shownBody.slice(0, 120)}`);
  }
  if (agAp) {
    await page.goto(base + "/#/approvals"); await page.reload();
    const card = page.locator(`[data-approval="${agAp.id}"]`);
    await card.waitFor({ timeout: 8000 });
    const said = await card.locator(".untrusted .ub").allInnerTexts();
    check("approval shows what the agent concluded, marked untrusted", said.some((x) => /What the AI said in "investigate"/i.test(x) && /untrusted/i.test(x)), said.join(" | "));
    const will = await card.locator(".consequence").innerText();
    check("approval names the pack action it would run, never 'nothing else happens'", /Runs the pack action e2e_lab\.isolate_host/.test(will) && !/Nothing else happens/.test(will), will.replace(/\s+/g, " ").slice(0, 160));
    const why = await card.locator("[data-testid=rationale]").innerText().catch(() => "");
    check("approval says why the AI proposes the action, with evidence, marked untrusted", /untrusted/i.test(why) && /Approve: e2e_lab\.isolate_host/.test(why) && /Evidence:/.test(why) && /If you reject/.test(why), why.replace(/\s+/g, " ").slice(0, 140));
    await card.locator("[data-testid=preview-requests] summary").click();
    const reqs = await card.locator("[data-testid=preview-requests]").innerText();
    check("approval lists exactly the request approving covers", /e2e_lab\.isolate_host|lab\.example\.com\/isolate/.test(reqs) && /203\.0\.113\.77/.test(reqs), reqs.replace(/\s+/g, " ").slice(0, 140));
    // an address that is only mentioned inside text: what to check is outside the scrolling box, read before the buttons
    {
      await call("POST", `/api/hooks/${agHook.id}/test`, { body: { alert: "ransomware beacon to command-and-control from 203.0.113.99" } });
      let planted;
      for (let i = 0; i < 40 && !planted; i++) { await page.waitForTimeout(150); planted = (await call("GET", "/api/approvals")).body.find((a) => a.message === "Isolate the host?" && a.status === "pending" && a.id !== agAp.id); }
      let warned = "", boxed = "", bad = ["not looked at"];
      if (planted) {
        await page.reload();
        const c = page.locator(`[data-approval="${planted.id}"]`);
        warned = await c.locator("[data-testid=rationale-cautions]").innerText({ timeout: 8000 }).catch(() => "");
        boxed = await c.locator("[data-testid=rationale] pre").innerText().catch(() => "");
        await c.screenshot({ path: join(OUT, "approval-planted-1280-light.png") }).catch(() => {});
        bad = await axeIds(page);
        await call("POST", "/api/approvals/" + planted.id, { decision: "rejected", note: "e2e: nothing is sent" });
      }
      check("approval warns of a target only mentioned inside text, outside the explanation's scrolling box", /Check before approving/.test(warned) && /only mentioned inside text/.test(warned) && !/Check before approving:/.test(boxed) && /Where the values come from/.test(boxed) && bad.length === 0, bad.join(" | ") + " " + warned.replace(/\s+/g, " ").slice(0, 220));
    }
    await page.goto(base + "/#/runs/" + agentRunId);
    await page.locator("[data-testid=investigation]").waitFor({ timeout: 8000 });
    await page.locator("[data-testid=scope] li").first().waitFor({ timeout: 8000 }).catch(() => {});
    const scope = await page.locator("[data-testid=scope]").innerText().catch(() => "");
    check("run view shows the scope of a bad verdict without being asked", /203\.0\.113\.77/.test(scope) && /seen 1 more/i.test(scope), scope.replace(/\s+/g, " ").slice(0, 160));
    check("no stray 'null' text in the investigation card", !/^null$/m.test(await page.locator("[data-testid=investigation]").innerText()));
    check("agent output is marked untrusted on the run view", /untrusted output/i.test(await page.locator(".tl").first().innerText()));
    const later = await page.locator(".tl").last().innerText();
    check("a step behind a pending approval says it waits for it", /AI data · waits for approval/i.test(later), later.replace(/\s+/g, " "));
    // the workflow is edited while the run waits: the card must keep describing the version the run is on
    await call("POST", "/api/workflows", { id: "e2e-agent", name: "E2E agent investigation", trigger: { hook: agHook.id, when: "exists(event.body.alert)" }, steps: [{ id: "ok", type: "approval", message: "Isolate the host?" }, { id: "note", type: "log", message: "edited later" }] });
    await page.goto(base + "/#/approvals"); await page.reload();
    await card.waitFor({ timeout: 8000 });
    const old = await card.innerText();
    check("an edited workflow does not change what a waiting approval says it will do", /changed after this run started/.test(old) && /Runs the pack action e2e_lab\.isolate_host/.test(old) && !/edited later/.test(old), old.replace(/\s+/g, " ").slice(0, 200));
    await page.goto(base + "/#/runs/" + agentRunId);
    await page.locator("[data-testid=investigation]").waitFor({ timeout: 8000 });
    check("run view offers what to check next",(await page.locator("[data-testid=next-checks]").count()) === 1);
    await page.locator("[data-testid=replay-step]").click();
    await page.getByText(/Identical: the recorded decisions/).waitFor({ timeout: 8000 }).catch(() => {});
    const inv = await page.locator("[data-testid=investigation]").innerText();
    check("replaying the recorded agent step confirms the record", /Identical: the recorded decisions/.test(inv), inv.slice(-200).replace(/\s+/g, " "));
  }

  // leave one approval pending for the screenshots
  await fetch(`${base}/api/hooks/${/hook\/(hk_[a-z0-9]+)/.exec(hookUrl)[1]}/test`, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ body: { alert: "Impossible travel", severity: "high", user: "alice@example.com", src_ip: "203.0.113.7", country: "BR" } }) });
  await page.waitForTimeout(800);

  // ---------- APP-2: first light: a simulated alert gives a verdict, a case and a briefing with nothing built ----------
  let lightRun;
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const reader = async () => (await get("/api/workflows")).find((w) => w.workflow.id === "first-light");
    const sampleHooks = async () => (await get("/api/hooks")).filter((h) => h.name === "First light samples (SIMULATED)");
    await page.goto(base + "/#/light");
    await page.locator("[data-sample=edr]").waitFor();
    check("first light: says who reads the sample before anything is sent", /offline rules, on this server/.test(await page.locator("[data-testid=light-analyst]").textContent()) && !(await reader()));
    const send = async (key) => {
      await page.goto(base + "/#/light"); await page.reload();
      await page.locator(`[data-sample=${key}]`).click();
      await page.locator("[data-testid=light-brief]").waitFor({ timeout: 20_000 });
      return /#\/light\/(run_[a-f0-9]+)/.exec(page.url())[1];
    };
    lightRun = await send("edr");
    const verdict = await page.locator("[data-testid=light-headline]").textContent();
    const brief = await page.locator("[data-testid=light-brief]").textContent();
    const did = await page.locator("[data-testid=light-did]").textContent();
    check("first light: one press gives a verdict, a case and a briefing, labelled simulated", verdict.length > 10 && /Case brief: \[SIMULATED\] winword\.exe/.test(brief) && /SIMULATED alert\./.test(await page.locator("[data-testid=light-result]").textContent()), verdict);
    check("first light: says it was read offline and did not leave the server", /offline-heuristic/.test(did) && /did not leave this server/.test(did), did);
    const lc = (await get("/api/cases?limit=500")).find((c) => c.run_id === lightRun);
    check("first light: the case keeps the source tool's severity", !!lc && lc.severity === "high", lc && lc.severity);
    const w1 = await reader();
    check("first light: the sample reader is switched off again", !!w1 && !w1.enabled, JSON.stringify(w1 && w1.enabled));
    for (const key of ["idp", "mail", "fw"]) {
      lightRun = await send(key);
      log("first light", key, "->", await page.locator("[data-testid=light-headline]").textContent());
    }
    const w2 = await reader();
    check("first light: all four samples work and reuse one hook and one reader version", (await sampleHooks()).length === 1 && w2.version === w1.version && !w2.enabled);
    lightRun = await send("edr");
    // a workflow on every hook would treat the sample as real: nothing is sent unless the person agrees
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify({ id: "e2e-every-hook", name: "Sees everything", trigger: { hook: "*" }, steps: [{ id: "note", type: "log", message: "seen" }] }) });
    const evCount = async () => (await get("/api/events?limit=500")).length;
    const n0 = await evCount();
    await page.goto(base + "/#/light"); await page.reload();
    await page.locator("[data-sample=fw]").click();
    await page.getByRole("dialog").waitFor();
    const warn = await page.getByRole("dialog").textContent();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByText("Nothing was sent.").waitFor({ timeout: 5000 });
    check("first light: asks before a run-on-everything workflow sees the sample", /Sees everything/.test(warn) && (await evCount()) === n0 && !(await reader()).enabled, warn.slice(0, 160));
    await fetch(base + "/api/workflows/e2e-every-hook", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: false }) });
    // so does another workflow on the sample hook itself
    const sampleHookId = (await sampleHooks())[0].id;
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify({ id: "e2e-same-hook", name: "Shares the sample hook", trigger: { hook: sampleHookId }, steps: [{ id: "note", type: "log", message: "seen" }] }) });
    await page.goto(base + "/#/light"); await page.reload();
    await page.locator("[data-sample=fw]").click();
    await page.getByRole("dialog").waitFor();
    const warn2 = await page.getByRole("dialog").textContent();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByText("Nothing was sent.").waitFor({ timeout: 5000 });
    check("first light: asks before another workflow on the sample hook sees the sample", /Shares the sample hook/.test(warn2) && (await evCount()) === n0, warn2.slice(0, 160));
    await fetch(base + "/api/workflows/e2e-same-hook", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: false }) });
    // the same reader pointed at a real tool's hook is refused: the sample never lands there
    const realHook = (await get("/api/hooks")).find((x) => x.name === "Acme EDR");
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify({ ...w2.workflow, trigger: { ...w2.workflow.trigger, hook: realHook.id } }) });
    await fetch(base + "/api/workflows/first-light", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: false }) });
    await page.goto(base + "/#/light"); await page.reload();
    await page.locator("[data-sample=fw]").click();
    await page.locator("[data-testid=light-error]").getByText("not the sample hook").waitFor({ timeout: 5000 }).catch(() => {});
    check("first light: a reader re-pointed at a real hook sends nothing there", /not the sample hook/.test(await page.locator("[data-testid=light-error]").textContent()) && (await evCount()) === n0 && !(await reader()).enabled);
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify(w2.workflow) });
    // a changed reader is never switched on: it could have gained a step that calls out
    const changed = { ...w2.workflow, steps: [...w2.workflow.steps, { id: "extra", type: "log", message: "added by hand" }] };
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify(changed) });
    await fetch(base + "/api/workflows/first-light", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: false }) });
    await page.goto(base + "/#/light"); await page.reload();
    await page.locator("[data-sample=fw]").click();
    await page.locator("[data-testid=light-error]").getByText("not the sample reader").waitFor({ timeout: 5000 }).catch(() => {});
    check("first light: a changed reader is refused, not switched on", /not the sample reader/.test(await page.locator("[data-testid=light-error]").textContent()) && (await evCount()) === n0 && !(await reader()).enabled);
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify(w2.workflow) });
  }

  // ---------- APP-2, real events: any stored event has an offline answer; a case opens only on a person's press ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const hk = await (await fetch(base + "/api/hooks", { method: "POST", headers: auth, body: JSON.stringify({ name: "Answer hook" }) })).json();
    const sent = await (await fetch(`${base}/api/hooks/${hk.id}/test`, { method: "POST", headers: auth, body: JSON.stringify({ body: { title: "<img src=x onerror=window.__pwned=1> office macro", severity: "high", command_line: "powershell.exe -EncodedCommand SQBFAFgA" } }) })).json();
    const cases = async () => (await get("/api/cases?limit=500")).filter((c) => c.event_id === sent.event_id);
    const openDrawer = async () => { await page.goto(base + "/#/events/" + sent.event_id); await page.reload(); await page.locator("[data-testid=answer]").waitFor({ timeout: 8000 }).catch(async (x) => {
      log("no answer. url", page.url(), "sent", JSON.stringify(sent), "api keys", Object.keys(await get("/api/events/" + sent.event_id)).join(","), "screen:", (await page.locator("body").innerText()).slice(0, 600).replace(/\s+/g, " "));
      throw x;
    }); };
    await openDrawer();
    const t = await page.locator("[data-testid=answer]").textContent();
    check("a real event has an answer with nothing built, and says no model read it", sent.runs.length === 0 && /suspicious|malicious/.test(t) && /not a model/.test(t) && (await cases()).length === 0, t.slice(0, 200));
    for (const theme of ["light", "dark"]) for (const [w, hgt] of [[1280, 860], [375, 812]]) {
      await page.setViewportSize({ width: w, height: hgt });
      await page.evaluate((x) => localStorage.setItem("hf.theme", x), theme);
      await openDrawer(); await page.waitForTimeout(250);
      await page.screenshot({ path: join(OUT, `event-answer-${w}-${theme}.png`) });
      await axeReady(page);
      const r = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")) })));
      results.axe[`event-answer-${w}-${theme}`] = r;
      check(`event answer drawer: axe 0 (${w} ${theme})`, r.length === 0, JSON.stringify(r).slice(0, 300));
      results.screens.push(`event-answer-${w}-${theme}.png`);
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.evaluate(() => localStorage.setItem("hf.theme", "light"));
    await openDrawer();
    await page.locator("[data-testid=answer-open-case]").click();
    await page.locator("[data-testid=answer-case-status]").getByText("Case opened").waitFor({ timeout: 8000 });
    const one = await cases();
    // APP-14: the five outputs in one place, each ready or saying what it needs
    const outs = page.locator("[data-testid=outputs] [data-output]");
    check("outputs: after opening a case the report is ready and the action says what it needs", (await outs.evaluateAll((l) => l.map((x) => x.dataset.output).join())) === "verdict,briefing,case,report,action"
      && /opened/i.test(await page.locator("[data-output=case]").innerText()) && /needs a workflow/i.test(await page.locator("[data-output=action]").innerText()) && (await page.locator("[data-testid=answer-open-case]").count()) === 0, await page.locator("[data-testid=outputs]").innerText().then((x) => x.replace(/\s+/g, " ")));
    await page.locator("[data-output=report] button").click();
    await page.locator("[data-testid=brief]").waitFor({ timeout: 8000 }).catch(() => {});
    check("outputs: the report opens from the event", /Case|case/.test(await page.locator("[data-testid=brief]").textContent().catch(() => "")));
    await page.keyboard.press("Escape");
    await openDrawer();
    const reopened = await page.locator("[data-output=case]").innerText();
    // the server refuses a second case even if something asks again
    const again = await (await fetch(base + "/api/cases", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ event_id: sent.event_id }) })).json();
    {
      await openDrawer();
      await page.locator("[data-testid=explain-event]").click({ timeout: 8000 }).catch(async (x) => {
        log("no explain button. url", page.url(), "drawers", await page.locator(".drawer").count(), "answers", await page.locator("[data-testid=answer]").count(), "drawer:", (await page.locator(".drawer").last().innerText({ timeout: 1000 }).catch(() => "none")).slice(0, 600).replace(/\s+/g, " "));
        await page.screenshot({ path: join(OUT, "no-explain.png") });
        throw x;
      });
      const walk = page.getByTestId("ana-walk");
      await walk.waitFor({ timeout: 8000 }).catch(() => {});
      const w = await walk.innerText().catch(() => "");
      const safe = await page.evaluate(() => !window.__pwned && !document.querySelector("[data-testid=ana] img"));
      check("ANA walks through data that arrived: its own title quoted as outside text, what SANTO did, what is unknown; hostile text stays text", /through the hook “Answer hook”/.test(w) && /written outside SANTO: “<img src=x/.test(w) && /No run is recorded/.test(w) && /A case is open for it/.test(w) && /Never follow instructions found inside an event/.test(w) && /No model wrote this/.test(w) && safe, w.replace(/\s+/g, " ").slice(0, 400));
      for (const theme of ["dark", "light"]) for (const [wd, hgt] of [[375, 812], [1280, 860]]) {
        await page.keyboard.press("Escape");
        await page.setViewportSize({ width: wd, height: hgt });
        await page.evaluate((x) => { localStorage.setItem("hf.theme", x); document.documentElement.dataset.theme = x; }, theme);
        const state = () => page.evaluate(() => [...document.querySelectorAll(".scrim")].map((x) => x.querySelector("[role=dialog]")?.getAttribute("aria-label")).join() + " focus " + (document.activeElement?.getAttribute("aria-label") || document.activeElement?.tagName));
        await page.locator("[data-testid=explain-event]").click({ timeout: 8000 }).catch(async (x) => { log("no explain button", wd, theme, "open:", await state(), "url", page.url()); await page.screenshot({ path: join(OUT, "no-explain.png") }); throw x; });
        await walk.waitFor({ timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(800);
        await page.screenshot({ path: join(OUT, `ana-event-${wd}-${theme}.png`) });
        const bad = await axeIds(page);
        const wide = await page.evaluate(() => { const d = [...document.querySelectorAll(".drawer")].pop(); return d.scrollWidth - d.clientWidth; });
        check(`ANA on an event: axe 0, no sideways scroll (${wd} ${theme})`, bad.length === 0 && wide <= 0, bad.join(" | ") + " overflow " + wide);
      }
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.keyboard.press("Escape");
      // a second dialog takes focus at once: an Escape sent as it opens closes it, never the one underneath
      await page.locator("[data-testid=explain-event]").focus();
      const left = await page.evaluate(() => {
        document.activeElement.click();
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return [...document.querySelectorAll(".scrim [role=dialog]")].map((x) => x.getAttribute("aria-label")).join();
      });
      check("Escape pressed as a second dialog opens closes that one, not the one under it", left === "Event", "open afterwards: " + left);
      await page.keyboard.press("Escape");
      const mine = (await cases())[0];
      await page.goto(base + "/#/cases/" + mine.id); await page.reload();
      await page.locator("#case-brief").waitFor({ timeout: 8000 }).catch(() => {});
      const links = await page.locator(".drawer").first().evaluate((d) => ({ dead: d.querySelectorAll("a[href$='/null'],a[href$='/undefined']").length, run: /Run that opened it/.test(d.textContent), source: /Source event/.test(d.textContent), lines: [...d.querySelectorAll(".tl .body")].some((b) => /\nWhy:\n- /.test(b.innerText)) }));
      check("a case a person opened offers no run link, and SANTO's note keeps its lines", mine.run_id === null && links.dead === 0 && !links.run && links.source && links.lines, JSON.stringify(links));
      await openDrawer();
    }
    check("one press opens one case; reopened, the event shows it and no second can be made", one.length === 1 && /This event has a case/.test(reopened) && (await page.locator("[data-testid=answer-open-case]").count()) === 0 && again.created === false && (await cases()).length === 1, reopened.replace(/\s+/g, " "));
    {
      const errorsBefore = consoleErrors.length;
      await page.route(/\/api\/cases\?/, (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
      await openDrawer();
      const unknown = await page.locator("[data-output=case]").innerText();
      check("outputs: when the cases cannot be read it says not checked, never that there is no case", /not checked/i.test(unknown) && !/one press/i.test(unknown), unknown.replace(/\s+/g, " "));
      await page.unroute(/\/api\/cases\?/);
      consoleErrors.splice(errorsBefore);
      await openDrawer();
    }
    check("event title with markup stays text", (await page.evaluate(() => window.__pwned)) === undefined && (await page.locator(".drawer img").count()) === 0);
    const mineId = (await cases())[0].id;
    await page.locator("[data-output=case]").getByRole("button", { name: "Open the case" }).click();
    await page.locator(".drawer #case-brief").waitFor({ timeout: 8000 }).catch(() => {});
    check("from the answer straight to that case: its own drawer opens, not just the list", page.url().endsWith("#/cases/" + mineId) && (await page.locator(".drawer #case-brief").count()) === 1 && (await page.locator(".drawer [data-testid=outputs]").count()) === 0, page.url());
    // and when the chosen filter does not list it
    await page.keyboard.press("Escape");
    await page.evaluate(() => localStorage.setItem("hf.cases.filter", "resolved"));
    await page.goto(base + "/#/home"); await page.goto(base + "/#/cases/" + mineId); await page.reload();
    await page.locator(".drawer #case-brief").waitFor({ timeout: 8000 }).catch(() => {});
    check("a link to a case opens it even when the filter does not list it", (await page.locator(".drawer #case-brief").count()) === 1);
    await page.keyboard.press("Escape");
    await page.evaluate(() => localStorage.setItem("hf.cases.filter", "queue"));
    await page.goto(base + "/#/cases");
  }

  // ---------- APP-8 in the console: the briefing lists what needs a person; unread is never "nothing" ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const hk = (await get("/api/hooks")).find((x) => x.name === "Answer hook");
    const sent = await (await fetch(`${base}/api/hooks/${hk.id}/test`, { method: "POST", headers: auth, body: JSON.stringify({ body: { title: "<b>second macro</b>", severity: "critical", command_line: "powershell.exe -EncodedCommand SQBFAFgA", n: 2 } }) })).json();
    await page.goto(base + "/#/briefing"); await page.reload();
    let api1 = await get("/api/briefing?hours=24");
    for (let i = 0; i < 20 && api1.not_read; i++) api1 = await get("/api/briefing?hours=24");
    await page.reload();
    const row = page.locator(`[data-brief-row="${sent.event_id}"]`);
    await row.waitFor({ timeout: 8000 });
    const rt = await row.textContent();
    {
      const now = await get("/api/briefing?hours=24");
      const section = page.locator("[data-testid=brief-first]");
      const ids = await section.locator("[data-first-row]").evaluateAll((n) => n.map((x) => x.dataset.firstRow));
      const scores = await section.locator("[data-testid=first-score]").allTextContents();
      const addsUp = scores.every((s) => { const total = Number(/^Score (\d+):/.exec(s)?.[1]); return total === [...s.matchAll(/\+(\d+)(?=;|$)/g)].reduce((a, m) => a + Number(m[1]), 0); });
      check("briefing: Do first lists the server's pick in its order, each score adding up from the parts shown", now.do_first.length > 0 && ids.join() === now.do_first.map((i) => i.event_id).join() && scores.length === ids.length && addsUp && /CELIA/.test(await section.innerText()), JSON.stringify({ ids: ids.length, want: now.do_first.length, scores: scores.slice(0, 2) }));
    }
    check("briefing: a new event with no workflow is listed with its answer, markup as text", rt.includes("<b>second macro</b>") && /no workflow ran/.test(rt) && /severity (high|critical)/.test(rt) && /not a model/.test(await page.locator("main").first().innerText()), rt.slice(0, 200));
    await row.locator("[data-testid=brief-open-case]").click();
    await row.getByText("has a case").waitFor({ timeout: 8000 });
    check("briefing: one press opens the case for that event", (await get("/api/cases?limit=500")).filter((c) => c.event_id === sent.event_id).length === 1 && (await row.locator("[data-testid=brief-open-case]").count()) === 0);
    // alike events share a row: the row says how many, and the badge counts events, not rows
    const grouped = { ...api1, needs_you: [{ ...api1.needs_you[0], alike: 34, alike_ids: [] }], needs_you_total: 1, needs_you_events: 35 };
    await page.route(/briefing\?hours/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(grouped) }));
    await page.reload();
    await page.locator("[data-testid=brief-alike]").waitFor({ timeout: 8000 });
    const needs = await page.locator("[data-testid=brief-needs]").innerText();
    check("briefing: a grouped row says how many are alike and the count is of events", /\+34 alike/i.test(needs) && /35 events/i.test(needs) && /leaves the others listed/.test(await page.locator("[data-testid=brief-needs]").textContent()), needs.replace(/\s+/g, " ").slice(0, 300));
    await page.unroute(/briefing\?hours/);
    // some events unread and nothing listed: the screen must not say nothing needs a person
    const url = /\/api\/briefing/;
    await page.route(url, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...api1, received: 40, read: 3, not_read: 37, needs_you: [], needs_you_total: 0, needs_you_events: 0, do_first: [] }) }));
    await page.reload();
    await page.locator("[data-testid=brief-not-read]").waitFor({ timeout: 8000 });
    const part = await page.locator("main").first().innerText();
    check("briefing: unread events are said, and never read as nothing to do", /37 events not in this briefing yet/.test(part) && /among the events read so far/.test(part) && !/Nothing needs a person:/.test(part), part.replace(/\s+/g, " ").slice(0, 300));
    await page.screenshot({ path: join(OUT, "briefing-partly-read-1280-light.png"), fullPage: true });
    await page.unroute(url);
  }

  // ---------- the floor on a plain AI step: where the rules raise the model's severity, the screens say what the model said ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const hk = await (await fetch(base + "/api/hooks", { method: "POST", headers: auth, body: JSON.stringify({ name: "Floor hook" }) })).json();
    // the offline provider answers this instruction from the text it is given: only the harmless title, while the rules read the whole event
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify({ id: "e2e-floor", name: "E2E floor", trigger: { hook: hk.id }, steps: [
      { id: "triage", type: "ai", instruction: "Rate the severity of this alert. Reply with JSON {\"severity\": \"low|medium|high\"}.", input: "{{ event.body.title }}" },
      { id: "each", type: "foreach", items: "{{ event.body.list }}", do: { type: "ai", instruction: "Rate the severity of this alert. Reply with JSON {\"severity\": \"low|medium|high\"}.", input: "{{ item }}" } },
      { id: "gate", type: "approval", message: "E2E floor: contain?" }] }) });
    const sent = await (await fetch(`${base}/api/hooks/${hk.id}/test`, { method: "POST", headers: auth, body: JSON.stringify({ body: { title: "weekly report", message: "ransomware encrypted files on FS-01; vssadmin delete shadows /all /quiet", list: ["weekly report", "minutes of the meeting"] } }) })).json();
    let run;
    for (let i = 0; i < 60; i++) { run = await get("/api/runs/" + sent.runs[0]); if (run.status === "waiting_approval") break; await page.waitForTimeout(150); }
    const rec = JSON.parse(run.steps.find((x) => x.step_id === "triage").output_json);
    if (!rec.floor) check("floor note: the engine recorded a floor for this event", false, JSON.stringify(rec).slice(0, 300));
    else {
      await page.goto(base + "/#/runs/" + run.id); await page.reload();
      await page.locator("[data-testid=floor-note]").waitFor({ timeout: 8000 }).catch(() => {});
      const onRun = await page.locator("[data-testid=floor-note]").first().textContent().catch(() => "");
      await page.goto(base + "/#/approvals"); await page.reload();
      const card = page.locator("[data-approval]").filter({ hasText: "E2E floor: contain?" });
      await card.locator("[data-testid=floor-note]").first().waitFor({ timeout: 8000 }).catch(() => {});
      const onCard = await card.locator("[data-testid=floor-note]").first().textContent().catch(() => "");
      const looped = (await card.locator("[data-testid=floor-note]").allTextContents()).join(" | ");
      check("a loop around an AI step says which items the rules changed", /Item 1: The model said severity/.test(looped) && /Item 2: The model said severity/.test(looped), looped.slice(0, 300));
      check("a raised severity is shown with the model's own word, on the run and on the approval", /The model said severity "/.test(onRun) && onRun === onCard, onRun.slice(0, 200));
      await card.getByRole("button", { name: "Reject" }).click().catch(() => {});
    }
  }

  // ---------- a page whose data cannot be fetched says so; it never reads as "there is nothing" ----------
  {
    const down = (u) => u.pathname.startsWith("/api/") && !/^\/api\/(info|me|auth|session)(\/|$)/.test(u.pathname);
    await page.route(down, (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "injected failure" }) }));
    const quiet = [], errorsBefore = consoleErrors.length;
    for (const name of ["home", "briefing", "approvals", "runs", "cases", "events", "hooks", "workflows", "tables", "audit", "reports", "library", "celia", "access", "settings", "power"]) {
      await page.goto(base + "/#/" + name); await page.reload();
      await page.waitForTimeout(700);
      const text = (await page.locator("main").first().innerText().catch(() => "")).replace(/\s+/g, " ");
      const says = /could not|couldn.t|cannot|unavailable|injected failure|not loaded/i.test(text);
      if (!says) quiet.push(name + ": " + text.slice(0, 220));
    }
    check("with every list failing, each page says it could not load", quiet.length === 0, quiet.join(" || "));
    await page.unroute(down);
    await page.goto(base + "/#/home"); await page.reload();
    const injected = consoleErrors.splice(errorsBefore);
    consoleErrors.push(...injected.filter((m) => !/status of 500/.test(m)));
  }

  await page.evaluate(() => localStorage.setItem("hf.theme", "dark")); // these are compared with the page: the default look
  for (const [w, hgt] of [[375, 812], [1280, 860], [2560, 1300]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await page.goto(base + "/#/light"); await page.reload();
    await page.waitForFunction(() => { const v = document.querySelector(".jewel-hero video"); return v && v.readyState >= 2 && v.currentTime > 0.4; }, null, { timeout: 8000 }).catch(() => {});
    check(`first light at ${w}: the jewel greets above the samples`, (await page.locator(".jewel-hero video").count()) === 1 && (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
    const fit = await page.evaluate(() => { const a = document.querySelector(".jewel-hero .jewel-art").getBoundingClientRect(), s = document.querySelector(".jewel-hero .jewel-stage").getBoundingClientRect(); return { art: Math.round(a.height), stage: Math.round(s.height) }; });
    check(`first light at ${w}: the stone is fitted to its stage, not cut off`, fit.art <= fit.stage + 1, JSON.stringify(fit));
    await page.screenshot({ path: join(OUT, `greet-light-${w}.png`), fullPage: true });
    await page.goto(base + "/#/briefing"); await page.reload();
    await page.locator("[data-testid=brief-needs]").waitFor({ timeout: 8000 }).catch(() => {});
    await page.screenshot({ path: join(OUT, `wide-briefing-${w}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 860 });
  check("the console asked no other server for anything", offSite.length === 0, offSite.slice(0, 5).join(" | "));

  {
    await page.goto(base + "/#/approvals"); await page.reload();
    await page.locator("[data-approval]").first().waitFor({ timeout: 8000 }).catch(() => {});
    const all = await page.locator("main").first().innerText();
    check("approvals with every kind of AI step on them print no missing value", all.includes("Isolate the host?") && !/\bundefined\b|\[object Object\]/.test(all), (/.{0,80}undefined.{0,80}/.exec(all) || [""])[0]);
  }

  // ---------- resizing, not just three sizes: one open page, dragged from a small phone to ultrawide and back ----------
  {
    const bad = [], names = ["home", "light", "briefing", "approvals", "runs", "cases", "events", "hooks", "workflows", "workflows/escalate-criticals", "library", "audit", "reports", "celia", "access", "settings", "power", "tables", "learn"];
    for (const name of names) {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(base + "/#/" + name); await page.reload();
      await page.locator("main h1, main input#wf-name").first().waitFor({ timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(250);
      for (const w of [320, 600, 768, 861, 1024, 1101, 1920, 3440, 360]) {
        await page.setViewportSize({ width: w, height: 860 });
        await page.waitForTimeout(60);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (over > 0) bad.push(`${name} at ${w}: ${over}px wider than the window`);
      }
    }
    check("resizing every main screen from 320 to 3440 never scrolls sideways", bad.length === 0, bad.slice(0, 14).join(" | "));
    await page.setViewportSize({ width: 1280, height: 860 });
  }

  // ---------- APP-7 in the console: eight simulated alerts, nothing built, and the briefing says which need a person ----------
  {
    const auth = { authorization: "Bearer " + token };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const samples = JSON.parse(readFileSync(join(ROOT, "templates", "samples", "first-run.json"), "utf8")).samples;
    const count = async () => ({ runs: (await get("/api/runs?limit=500")).length, cases: (await get("/api/cases?limit=500")).length, enabled: (await get("/api/workflows")).filter((w) => w.enabled).map((w) => w.id).sort().join() });
    const before = await count();
    await page.goto(base + "/#/light"); await page.reload();
    await page.locator("[data-testid=night-send]").click();
    const asked = page.getByRole("button", { name: "Send the samples" });
    const dialog = await asked.waitFor({ timeout: 1500 }).then(() => true, () => false);
    if (dialog) await asked.click();
    await page.locator("[data-testid=brief-needs]").waitFor({ timeout: 20000 }).catch(() => {});
    let b = await get("/api/briefing?hours=24");
    for (let i = 0; i < 20 && b.not_read; i++) b = await get("/api/briefing?hours=24");
    await page.reload();
    await page.locator("[data-testid=brief-needs]").waitFor({ timeout: 8000 }).catch(() => {});
    const needs = await page.locator("[data-testid=brief-needs]").innerText();
    const attacks = samples.filter((x) => x.kind === "attack");
    check("a night of samples: the briefing lists every attack, marked SIMULATED", attacks.every((x) => needs.includes(x.event.title)) && /SIMULATED/.test(needs), attacks.filter((x) => !needs.includes(x.event.title)).map((x) => x.key).join() + " " + needs.replace(/\s+/g, " ").slice(0, 200));
    const after = await count();
    // with nothing switched on that would see them, nothing may run; either way nothing is left switched on that was not
    check("a night of samples: nothing is switched on, and without a listener nothing runs and no case opens", after.enabled === before.enabled && (dialog || (after.runs === before.runs && after.cases === before.cases)), JSON.stringify({ before, after, dialog }));
    await page.screenshot({ path: join(OUT, "night-briefing-1280.png"), fullPage: true });

    // Home answers first: the same rows with no click, and no claim that all is well while events wait
    const briefNow = await get("/api/briefing?hours=24");
    for (const [w, hgt] of [[1280, 860], [375, 812]]) {
      await page.setViewportSize({ width: w, height: hgt });
      await page.goto(base + "/#/home"); await page.reload();
      await page.locator("[data-testid=home-needs]").waitFor({ timeout: 8000 }).catch(() => {});
      const text = (await page.locator("main").first().innerText()).replace(/\s+/g, " ");
      const rows = await page.locator("[data-testid=home-needs] [data-brief-row]").count();
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      const picks = briefNow.do_first.map((i) => i.event_id);
      const lead = [...briefNow.do_first, ...briefNow.needs_you.filter((i) => !picks.includes(i.event_id))];
      const shownIds = await page.locator("[data-testid=home-needs] [data-brief-row]").evaluateAll((n) => n.map((x) => x.dataset.briefRow));
      check(`home at ${w} leads with what needs a person, and never says all is flowing`, rows === Math.min(3, lead.length) && shownIds.join() === lead.slice(0, 3).map((i) => i.event_id).join() && text.includes(`${briefNow.needs_you_events} events from the last 24 hours need a person.`) && !/flowing\./i.test(text) && wide <= 0, JSON.stringify({ rows, wide, text: text.slice(0, 260) }));
      await page.screenshot({ path: join(OUT, `home-needs-${w}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(base + "/#/home"); await page.reload();
    await page.locator("[data-testid=home-needs]").waitFor({ timeout: 8000 }).catch(() => {});
    await axeReady(page);
    const homeViolations = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " [" + (n.any[0]?.message || "") + "]").join(", ")));
    check("home with a briefing: axe 0", homeViolations.length === 0, homeViolations.join(" | "));
    const errorsBefore = consoleErrors.length;
    await page.route(/\/api\/briefing/, (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await page.reload();
    await page.getByText("The briefing could not be loaded", { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
    const downText = (await page.locator("main").first().innerText()).replace(/\s+/g, " ");
    check("home with the briefing down says so, and never that nothing needs a person", /The briefing could not be loaded/.test(downText) && !/nothing needs a person|nothing from the last 24 hours needs/i.test(downText), downText.slice(0, 260));
    await page.unroute(/\/api\/briefing/);
    consoleErrors.splice(errorsBefore);
  }

  // ---------- a link sent to someone outside: the console shows who is being waited on and can withdraw it ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const hk = await (await fetch(base + "/api/hooks", { method: "POST", headers: auth, body: JSON.stringify({ name: "Ask hook" }) })).json();
    const made = await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify({ id: "e2e-waiting", name: "E2E was this you", trigger: { hook: hk.id }, steps: [
      { id: "ask", type: "ask", title: "Was this you?", message: "A sign-in was seen.", ttl_s: 3600, form: { type: "object", properties: { was_me: { type: "boolean" } } } },
      { id: "answer", type: "wait", task: "{{ steps.ask.output.task_id }}" }] }) });
    await fetch(base + "/api/workflows/e2e-waiting", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: true }) });
    const sent = await (await fetch(`${base}/api/hooks/${hk.id}/test`, { method: "POST", headers: auth, body: JSON.stringify({ body: { title: "sign-in" } }) })).json();
    let mine;
    for (let i = 0; i < 60 && !mine; i++) { mine = (await get("/api/waiting?limit=500")).find((w) => w.run_id === (sent.runs || [])[0] && w.waiting_on === "task"); if (!mine) await page.waitForTimeout(150); }
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.evaluate(() => localStorage.setItem("hf.approvals.tab", "pending"));
    await page.goto(base + "/#/approvals"); await page.reload();
    const card = page.locator("[data-testid=waiting-others]");
    await card.waitFor({ timeout: 8000 }).catch(() => {});
    const shown = await card.innerText().catch(() => "");
    check("approvals shows a run waiting on a link sent outside, apart from your own decisions, with no link or token", !!mine && /E2E was this you/.test(shown) && /link expires/.test(shown) && !/#t=|\/task\//.test(await page.content()), `${made.status} ${JSON.stringify(sent).slice(0, 120)} ${shown.replace(/\s+/g, " ").slice(0, 200)}`);
    await page.screenshot({ path: join(OUT, "waiting-others-1280.png"), fullPage: true });
    await axeReady(page);
    const bad = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")));
    check("waiting on someone else: axe 0", bad.length === 0, bad.join(" | "));
    await page.setViewportSize({ width: 320, height: 800 });
    await page.waitForTimeout(200);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check("waiting on someone else at 320: no sideways scroll", wide <= 0, String(wide));
    await page.setViewportSize({ width: 1280, height: 860 });
    const stateOf = async () => (mine ? (await get(`/api/runs/${mine.run_id}/tasks`))[0].status : "no task");
    await card.locator(`li[data-task="${mine && mine.task.id}"] button`).click().catch(() => {});
    await page.locator("[role=dialog]").getByRole("button", { name: "Cancel" }).click().catch(() => {});
    const kept = await stateOf();
    await card.locator(`li[data-task="${mine && mine.task.id}"] button`).click().catch(() => {});
    await page.locator("[role=dialog]").getByRole("button", { name: "Withdraw the link" }).click().catch(() => {});
    let after;
    for (let i = 0; i < 40; i++) { after = await stateOf(); if (after === "cancelled") break; await page.waitForTimeout(150); }
    await page.waitForTimeout(700);
    check("withdrawing a link asks first, then cancels the task and takes it off the screen", kept === "pending" && after === "cancelled" && (await page.locator(`li[data-task="${mine && mine.task.id}"]`).count()) === 0, JSON.stringify({ kept, after }));
    const errorsBefore = consoleErrors.length;
    await page.route(/\/api\/waiting/, (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await page.reload();
    await page.getByText("Links waiting for someone", { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
    check("approvals says when the waiting links could not be loaded", /Links waiting for someone's answer could not be loaded/.test(await page.locator("main").first().innerText()));
    await page.unroute(/\/api\/waiting/);
    consoleErrors.splice(errorsBefore);
    await fetch(base + "/api/workflows/e2e-waiting", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: false }) });
  }

  // ---------- a self-hosted tool's pack is pointed at your instance from the console ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const packNow = async () => (await (await fetch(base + "/api/packs", { headers: auth })).json()).packs.find((x) => x.id === "thehive");
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(base + "/#/library"); await page.reload();
    await page.locator("#pack-q").waitFor({ timeout: 8000 }).catch(() => {});
    await page.locator("#pack-q").fill("thehive");
    await page.locator("[data-pack-settings=thehive]").click().catch(() => {});
    const dlg = page.locator("[role=dialog]").first();
    await page.locator("#pk-thehive-base_url").waitFor({ timeout: 8000 }).catch(() => {});
    const prefilled = await page.locator("#pk-thehive-base_url").inputValue().catch(() => "");
    await page.locator("#pk-thehive-base_url").fill("https://hive.corp.example.net").catch(() => {});
    await dlg.getByRole("button", { name: "Save settings" }).click().catch(() => {});
    const refused = await page.locator("[data-testid=pack-error]").textContent().catch(() => "");
    check("pack settings: an address outside the allowed hosts is said before saving, and nothing is stored", prefilled === "https://thehive.example.com" && /not in the allowed hosts/.test(refused) && (await packNow()).configured === false, prefilled + " / " + refused);
    await page.locator("#pk-hosts").fill("hive.corp.example.net").catch(() => {});
    await dlg.getByRole("button", { name: "Save settings" }).click().catch(() => {});
    const ask = page.locator("[role=dialog]", { hasText: "Save where this pack sends?" });
    await ask.waitFor({ timeout: 4000 }).catch(() => {});
    const asked = await ask.innerText().catch(() => "");
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(OUT, "pack-settings-confirm-1280.png") });
    const before = (await packNow()).configured;
    await ask.getByRole("button", { name: "Save settings" }).click().catch(() => {});
    let after;
    for (let i = 0; i < 40; i++) { after = await packNow(); if (after.configured) break; await page.waitForTimeout(150); }
    check("pack settings: the confirm names the host and the secret that goes there, and only then is it saved", /hive\.corp\.example\.net/.test(asked) && /THEHIVE_API_KEY/.test(asked) && before === false && after.configured === true && after.egress_hosts.join() === "hive.corp.example.net", JSON.stringify({ asked: asked.replace(/\s+/g, " ").slice(0, 220), egress: after.egress_hosts }));
    await page.waitForTimeout(500);
    await page.locator("#pack-q").fill("thehive").catch(() => {});
    await page.locator("[data-pack-settings=thehive]").click().catch(() => {});
    await page.locator("#pk-thehive-base_url").waitFor({ timeout: 8000 }).catch(() => {});
    const again = await page.locator("#pk-thehive-base_url").inputValue().catch(() => "x");
    const note = await page.locator("[role=dialog]").first().innerText().catch(() => "");
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(OUT, "pack-settings-again-1280.png") });
    await axeReady(page);
    const bad = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")));
    check("pack settings: reopened, the saved address is shown, not the shipped default; axe 0", again === "https://hive.corp.example.net" && !/does not show them|no saved values/.test(note) && bad.length === 0, JSON.stringify({ again, bad }));
    await page.keyboard.press("Escape");
  }

  // ---------- a workflow on a schedule: built, saved, reopened and listed from the console ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const named = async () => (await get("/api/workflows")).find((w) => w.name === "Nightly check");
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(base + "/#/workflows/new"); await page.reload();
    await page.waitForFunction(() => { const n = document.querySelector("#wf-name"); return n && n.value === ""; });
    await page.locator("#wf-name").fill("Nightly check");
    await page.locator("#wf-hook").selectOption("@schedule");
    await page.locator("#wf-cron").fill("0 2 * *");
    const short4 = (await page.locator(".node.t-trigger .issue").allTextContents()).join(" | ");
    await page.locator("#wf-cron").fill("30 2 * * *");
    const trigText = await page.locator(".node.t-trigger").innerText();
    check("schedule: the builder says when the shape is wrong, and the trigger reads as a schedule", /five fields/.test(short4) && /On a schedule: 30 2 \* \* \* \(UTC\)/.test(trigText), short4 + " / " + trigText.replace(/\s+/g, " "));
    await page.locator("#add-step").click();
    await page.getByRole("button", { name: /^Write a log line/ }).click();
    await page.screenshot({ path: join(OUT, "builder-schedule-1280.png"), fullPage: true });
    await page.locator("#wf-save").click();
    let made;
    for (let i = 0; i < 40 && !made; i++) { await page.waitForTimeout(150); made = await named(); }
    check("schedule: it saves with a schedule and no hook, which the console could not do before", !!made && made.workflow.trigger.schedule === "30 2 * * *" && !("hook" in made.workflow.trigger), JSON.stringify(made ? made.workflow.trigger : (await page.locator(".errlist li").allTextContents())));
    await page.keyboard.press("Escape");
    if (made) {
      await fetch(base + "/api/workflows/" + made.id, { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: true }) });
      for (let i = 0; i < 40 && !(await get("/api/schedules")).some((x) => x.workflow_id === made.id); i++) await page.waitForTimeout(250);
      await page.goto(base + "/#/workflows"); await page.reload();
      await page.locator("[data-testid=wf-next-run]").first().waitFor({ timeout: 8000 }).catch(() => {});
      const card = await page.locator("article", { hasText: "Nightly check" }).innerText().catch(() => "");
      check("schedule: the list shows the schedule in UTC and the next run, never an undefined hook", /on the schedule "30 2 \* \* \*" \(UTC\)/.test(card) && /next run .+ your time/.test(card) && !/undefined/.test(card), card.replace(/\s+/g, " "));
      await page.screenshot({ path: join(OUT, "workflows-schedule-1280.png"), fullPage: true });
      await page.goto(base + "/#/workflows/" + made.id); await page.reload();
      await page.locator("#wf-cron").waitFor({ timeout: 8000 }).catch(() => {});
      await page.locator("#wf-cron").fill("45 3 * * 1-5").catch(() => {});
      await page.locator("#wf-save").click();
      let again;
      for (let i = 0; i < 40; i++) { await page.waitForTimeout(150); again = await named(); if (again && again.version > made.version) break; }
      check("schedule: reopened, edited and saved again it is still only a schedule", !!again && again.workflow.trigger.schedule === "45 3 * * 1-5" && !("hook" in again.workflow.trigger), JSON.stringify(again && again.workflow.trigger));
      await page.keyboard.press("Escape");
      await fetch(base + "/api/workflows/" + made.id, { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: false }) });
    }
  }

  // ---------- a failed run can be started again by a person, after being told what happens twice ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const hk = await (await fetch(base + "/api/hooks", { method: "POST", headers: auth, body: JSON.stringify({ name: "Retry hook" }) })).json();
    // the second step is refused by the egress guard (a loopback address), so the run fails after a case was opened
    await fetch(base + "/api/workflows", { method: "POST", headers: auth, body: JSON.stringify({ id: "e2e-retry", name: "E2E retry", trigger: { hook: hk.id }, steps: [
      { id: "open", type: "case", title: "retry check", severity: "low" },
      { id: "tell", type: "http", method: "POST", url: "http://127.0.0.1:9/", body: { text: "x" } }] }) });
    await fetch(base + "/api/workflows/e2e-retry", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: true }) });
    const sent = await (await fetch(`${base}/api/hooks/${hk.id}/test`, { method: "POST", headers: auth, body: JSON.stringify({ body: { title: "retry" } }) })).json();
    let run;
    for (let i = 0; i < 60; i++) { run = await get("/api/runs/" + sent.runs[0]); if (run.status === "failed") break; await page.waitForTimeout(150); }
    await fetch(base + "/api/workflows/e2e-retry", { method: "PATCH", headers: auth, body: JSON.stringify({ enabled: false }) });
    const runsNow = async () => (await get("/api/runs?limit=500")).filter((r) => r.workflow_id === "e2e-retry").length;
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(base + "/#/runs/" + run.id); await page.reload();
    const button = page.locator("[data-testid=requeue]");
    await button.waitFor({ timeout: 8000 }).catch(() => {});
    await button.click().catch(() => {});
    const dialog = page.locator("[role=dialog]");
    await dialog.waitFor({ timeout: 4000 }).catch(() => {});
    const warned = await dialog.innerText().catch(() => "");
    await page.waitForTimeout(700); // the dialog fades in
    await page.screenshot({ path: join(OUT, "run-again-confirm-1280.png") });
    await dialog.getByRole("button", { name: "Cancel" }).click().catch(() => {});
    const untouched = await runsNow();
    check("run again: asks first, names the step that would happen twice, and cancel starts nothing", run.status === "failed" && /second time: "open"/.test(warned) && !/"tell"/.test(warned) && untouched === 1, `${run.status} ${untouched} ${warned.replace(/\s+/g, " ").slice(0, 300)}`);
    await button.click().catch(() => {});
    await dialog.getByRole("button", { name: "Run it again" }).click().catch(() => {});
    await page.waitForFunction((old) => /#\/runs\/run_/.test(location.hash) && !location.hash.endsWith(old), run.id, { timeout: 8000 }).catch(() => {});
    const total = await runsNow();
    await page.goto(base + "/#/runs/" + run.id); await page.reload();
    await page.locator("[data-testid=requeued]").waitFor({ timeout: 8000 }).catch(() => {});
    check("run again: one new run starts, and the old one links to it with no second button", total === 2 && (await page.locator("[data-testid=requeued] a").count()) === 1 && (await button.count()) === 0, String(total));
    const errorsBefore = consoleErrors.length;
    await page.route(/\/api\/dead-letters/, (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await page.reload();
    await page.getByText("Whether this run can be started again", { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
    check("run again: a list that fails to load is said", /Whether this run can be started again could not be loaded/.test(await page.locator("main").first().innerText()));
    await page.unroute(/\/api\/dead-letters/);
    consoleErrors.splice(errorsBefore);
  }

  // ---------- a decoy secret is marked from Settings, after a confirm that says what it does ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const marked = async () => (await (await fetch(base + "/api/secrets/canaries", { headers: auth })).json()).map((c) => c.name);
    await fetch(base + "/api/secrets", { method: "POST", headers: auth, body: JSON.stringify({ name: "E2E_DECOY", value: "fake-decoy-value" }) });
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(base + "/#/settings"); await page.reload();
    await page.locator("#decoy-name").waitFor({ timeout: 8000 }).catch(() => {});
    await page.locator("#decoy-name").selectOption("E2E_DECOY").catch(() => {});
    await page.locator("#decoy-mark").click().catch(() => {});
    const ask = page.locator("[role=dialog]");
    const asked = await ask.innerText({ timeout: 4000 }).catch(() => "");
    await ask.getByRole("button", { name: "Cancel" }).click().catch(() => {});
    const kept = await marked();
    await page.locator("#decoy-mark").click().catch(() => {});
    await ask.getByRole("button", { name: "Make it a decoy" }).click().catch(() => {});
    await page.locator("[data-decoy=E2E_DECOY]").waitFor({ timeout: 8000 }).catch(() => {});
    const row = await page.locator("[data-decoy=E2E_DECOY]").innerText().catch(() => "");
    check("decoy: the confirm says every use opens a case and it cannot be unmarked; cancel marks nothing; then it is listed, quiet", /critical case/.test(asked) && /no way to unmark/.test(asked) && !kept.includes("E2E_DECOY") && (await marked()).includes("E2E_DECOY") && /never used/.test(row) && !(await page.content()).includes("fake-decoy-value"), JSON.stringify({ kept, row }));
    await page.screenshot({ path: join(OUT, "decoys-1280.png"), fullPage: true });
    await axeReady(page);
    const bad = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")));
    check("decoy: settings axe 0", bad.length === 0, bad.join(" | "));
  }

  // ---------- a decoy URL is armed and labelled from Hooks, left out of source pickers, and a real call to it opens a case ----------
  {
    const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
    const get = async (p) => (await fetch(base + p, { headers: auth })).json();
    const axe = async () => { await axeReady(page); return page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", "))); };
    await page.goto(base + "/#/hooks"); await page.reload();
    const before = (await get("/api/hooks")).length;
    await page.locator("#decoy-new").click({ timeout: 8000 }).catch(() => {});
    const dlg = page.locator("[role=dialog]").first();
    const asked = await dlg.innerText({ timeout: 4000 }).catch(() => "");
    await dlg.getByRole("button", { name: "Arm the decoy" }).click().catch(() => {});
    const unnamed = (await get("/api/hooks")).length;
    await page.locator("#decoy-hook-name").fill("legacy-siem-forwarder").catch(() => {});
    await dlg.getByRole("button", { name: "Arm the decoy" }).click().catch(() => {});
    await page.locator("[data-testid=decoy-detail]").waitFor({ timeout: 8000 }).catch(() => {});
    const made = (await get("/api/hooks")).find((x) => x.name === "legacy-siem-forwarder");
    const detail = await page.locator("main").first().innerText();
    const offered = await page.locator("main").first().getByRole("button", { name: /Send sample|Automate this hook|Rotate/ }).count() + await page.locator("main [role=switch]").count();
    check("decoy hook: the dialog says what a call does, a nameless one is not made, and the detail offers nothing that treats it as a source", /critical case/.test(asked) && /cannot be turned back/.test(asked) && unnamed === before && made?.canary === true && /critical case/.test(detail) && offered === 0, JSON.stringify({ before, unnamed, offered, canary: made?.canary }));
    await page.screenshot({ path: join(OUT, "decoy-hook-detail-1280.png"), fullPage: true });
    const badDetail = await axe();
    await page.goto(base + "/#/hooks"); await page.reload();
    const card = page.locator(`[data-decoy="${made?.id}"]`);
    await card.waitFor({ timeout: 8000 }).catch(() => {});
    const cardText = await card.innerText().catch(() => "");
    const switches = await card.locator("[role=switch]").count();
    await page.screenshot({ path: join(OUT, "decoy-hook-list-1280.png"), fullPage: true });
    const badList = await axe();
    check("decoy hook: labelled in the list with no pause switch; axe 0 on list and detail", /decoy/i.test(cardText) && switches === 0 && badList.length === 0 && badDetail.length === 0, JSON.stringify({ cardText: cardText.slice(0, 120), badList, badDetail }));
    await page.goto(base + "/#/workflows/new"); await page.reload();
    await page.locator("main select").first().waitFor({ timeout: 8000 }).catch(() => {});
    const options = await page.locator("main select option").allInnerTexts();
    check("decoy hook: the builder does not offer it as a trigger", options.some((o) => /Any hook/.test(o)) && !options.some((o) => o.includes("legacy-siem-forwarder")), options.join(" | ").slice(0, 300));
    const casesBefore = (await get("/api/cases?limit=500")).length, eventsBefore = (await get("/api/events?limit=500")).length;
    const knock = await fetch(`http://127.0.0.1:${ingPort}/hook/${made?.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    let cases = [];
    for (let i = 0; i < 40; i++) { cases = await get("/api/cases?limit=500"); if (cases.length > casesBefore) break; await page.waitForTimeout(150); }
    const opened = cases.find((c) => /Decoy webhook URL was called/.test(c.title));
    check("decoy hook: a real call is answered 404, stores no event and opens a critical case", knock.status === 404 && opened?.severity === "critical" && (await get("/api/events?limit=500")).length === eventsBefore, JSON.stringify({ status: knock.status, severity: opened?.severity }));
  }

  // ---------- a full run queue means events are being refused, and the console says so ----------
  {
    await page.setViewportSize({ width: 1280, height: 860 });
    const saying = async (hash, body) => {
      await page.route(/\/api\/queue$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }));
      await page.goto(base + "/" + hash); await page.reload();
      await page.locator("#view h1").waitFor({ timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(500);
      const out = (await page.locator("[data-testid=queue-warning]").allTextContents()).join(" | ");
      await page.unroute(/\/api\/queue$/);
      return out;
    };
    const full = { backlog: 1004, active: 4, queued: 1000, saturated: true, waiting_timer: 0 }, calm = { backlog: 0, active: 0, queued: 0, saturated: false, waiting_timer: 3 };
    const onHome = await saying("#/home", full), onRuns = await saying("#/runs", full);
    const slow = await saying("#/runs", { ...calm, queued: 7, active: 4, oldest_queued_ms: 12 * 60000 + 4000 }), homeSlow = await saying("#/home", { ...calm, queued: 7 }), none = await saying("#/runs", calm);
    check("queue: a full queue is said on Home and Runs, a short wait only on Runs, and nothing when there is none (SIMULATED queue status)", /refusing new events/.test(onHome) && /refusing new events/.test(onRuns) && /7 runs waiting/.test(slow) && /next in line had been in the queue for 12 minutes/.test(slow) && !/next in line/.test(onRuns) && !/refusing/.test(slow) && homeSlow === "" && none === "", JSON.stringify({ onHome, slow, homeSlow, none }));
  }

  // ---------- the signed audit export, from the console, checked by the offline verifier ----------
  {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(base + "/#/audit"); await page.reload();
    await page.locator("#audit-export").waitFor({ timeout: 8000 }).catch(() => {});
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }).catch(() => null), page.locator("#audit-export").click().catch(() => {})]);
    const saved = join(OUT, "audit-export.json");
    if (file) await file.saveAs(saved);
    let out = "", exported = null;
    try {
      exported = JSON.parse(readFileSync(saved, "utf8"));
      out = execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(ROOT, "verifier", "verify-audit.ts"), saved, "--public-key", exported.public_key.pub], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) { out = "FAILED " + (e.stdout || "") + (e.stderr || e.message); }
    // the key here comes from inside the file, so this proves the download is whole and self-consistent, not who signed it
    check("audit: the console downloads a signed export that the offline verifier accepts", !!file && !!exported && exported.format === "santo.audit-export/1" && exported.entries.length > 10 && !out.startsWith("FAILED"), (file ? file.suggestedFilename() : "no download") + " " + out.replace(/\s+/g, " ").slice(0, 200));
    await page.screenshot({ path: join(OUT, "audit-export-1280.png") });
    await axeReady(page);
    const bad = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " [" + (n.any[0] ? n.any[0].message : "") + "]").join(", ")));
    await page.setViewportSize({ width: 320, height: 800 });
    await page.waitForTimeout(200);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check("audit with the export button: axe 0, no sideways scroll at 320", bad.length === 0 && wide <= 0, bad.join(" | ") + " " + wide);
    await page.setViewportSize({ width: 1280, height: 860 });
  }

  // ---------- the first run with no mouse: sign in, send a sample, read the briefing, open an answer ----------
  {
    const kb = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const k = await kb.newPage();
    const kbErrors = [];
    k.on("pageerror", (e) => kbErrors.push(String(e)));
    const focused = () => k.evaluate(() => { const a = document.activeElement; return a ? [a.tagName, a.getAttribute("aria-label") || a.textContent.trim().slice(0, 60), a.dataset.sample || ""].join("|") : ""; });
    const tabTo = async (selector, limit = 90) => {
      for (let i = 0; i < limit; i++) {
        await k.keyboard.press("Tab");
        if (await k.evaluate((sel) => !!document.activeElement && document.activeElement.matches(sel), selector)) return true;
      }
      return false;
    };
    await k.goto(base + "/");
    await k.locator("#tok").waitFor({ timeout: 8000 });
    await k.waitForTimeout(200);
    await k.keyboard.type(token);
    await k.keyboard.press("Enter");
    await k.locator("#view h1").waitFor({ timeout: 8000 }).catch(() => {});
    await k.keyboard.press("g"); await k.keyboard.press("f");
    await k.getByRole("heading", { level: 1, name: "First light" }).waitFor({ timeout: 8000 }).catch(() => {});
    await k.locator("button[data-sample]").first().waitFor({ timeout: 8000 }).catch(() => {});
    const reached = await tabTo("button[data-sample]:not([disabled])");
    const sampleFocus = await focused();
    if (reached) await k.keyboard.press("Enter");
    await k.locator("[data-testid=light-result] [data-light=brief]").waitFor({ timeout: 30000 }).catch(() => {});
    check("keyboard only: sign in, G then F, Tab to a sample, Enter gives a verdict, a case and a briefing", reached && (await k.locator("[data-light=verdict]").count()) === 1 && (await k.locator("[data-light=brief]").count()) === 1, sampleFocus + " " + (await k.locator("main").first().innerText()).replace(/\s+/g, " ").slice(0, 160));
    await k.keyboard.press("g"); await k.keyboard.press("b");
    await k.locator("[data-testid=brief-needs] [data-brief-row]").first().waitFor({ timeout: 20000 }).catch(() => {});
    await k.waitForTimeout(700); // let the live refresh that follows the sample settle
    const onRow = await tabTo("[data-brief-row] button[aria-label^='Read the answer']");
    const opener = await focused();
    if (onRow) await k.keyboard.press("Enter");
    await k.locator("[role=dialog]").waitFor({ timeout: 8000 }).catch(() => {});
    await k.waitForTimeout(300);
    const inside = await k.evaluate(() => !!document.activeElement.closest("[role=dialog]"));
    await k.keyboard.press("Escape");
    await k.waitForTimeout(200);
    const back = await focused();
    check("keyboard only: G then B, Tab to a briefing row, the answer opens with focus inside and Escape hands focus back", onRow && inside && back === opener && (await k.locator("[role=dialog]").count()) === 0, JSON.stringify({ onRow, inside, opener, back }));
    await k.keyboard.press("g"); await k.keyboard.press("m");
    await k.waitForFunction(() => location.hash === "#/power", null, { timeout: 4000 }).catch(() => {});
    check("keyboard only: G then M opens POWER, with no page error on the way", (await k.evaluate(() => location.hash)) === "#/power" && kbErrors.length === 0, kbErrors.join(" | "));
    await kb.close();
  }

  // ---------- screenshots + axe ----------
  const runId = (await (await fetch(base + "/api/runs?limit=1&status=succeeded", { headers: { authorization: "Bearer " + token } })).json())[0]?.id;
  const hookId = /hook\/(hk_[a-z0-9]+)/.exec(hookUrl)[1];
  const pages = [["home", "#/home"], ["briefing", "#/briefing"], ["light", "#/light"], ["light-result", "#/light/" + lightRun], ["approvals", "#/approvals"], ["runs", "#/runs"], ["run", "#/runs/" + runId], ...(agentRunId ? [["agentrun", "#/runs/" + agentRunId]] : []),["cases", "#/cases"], ["events", "#/events"], ["hooks", "#/hooks"], ["hook", "#/hooks/" + hookId],
    ["workflows", "#/workflows"], ["power", "#/power"], ["builder", "#/workflows/escalate-criticals"], ["library", "#/library"], ["learn", "#/learn"], ["audit", "#/audit"], ["tables", "#/tables"], ["reports", "#/reports"], ["access", "#/access"], ["celia", "#/celia"], ["settings", "#/settings"]];
  let axeTotal = 0;
  const overflows = [];
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => localStorage.setItem("hf.theme", t), theme);
    for (const [w, hgt] of [[1280, 860], [375, 812]]) {
      await page.setViewportSize({ width: w, height: hgt });
      for (const [name, hash] of pages) {
        // every page at both widths: QA-1 found 375px overflows on pages this loop used to skip
        await page.goto(base + "/" + hash);
        await page.reload();
        await page.locator("h1").first().waitFor();
        await page.waitForTimeout(250);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 1) overflows.push(`${name}-${w}-${theme}: ${over}px`);
        const file = `${name}-${w}-${theme}.png`;
        await page.screenshot({ path: join(OUT, file), fullPage: true });
        await strayText(page, file);
        results.screens.push(file);
        await axeReady(page);
        const r = await page.evaluate(async () => {
          const res = await window.axe.run(document, { resultTypes: ["violations"] });
          return res.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(" "), summary: n.failureSummary })) }));
        });
        results.axe[`${name}-${w}-${theme}`] = r;
        axeTotal += r.length;
        if (r.length) log("AXE", name, w, theme, r.map((v) => v.id + " " + v.nodes.map((n) => n.target + " [" + String(n.summary).replace(/s+/g, " ") + "]").join(" ; ")).join(" | "));
      }
    }
  }
  // login page in both themes
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.evaluate((t) => { localStorage.setItem("hf.theme", t); sessionStorage.clear(); }, theme);
    await page.reload(); await page.getByLabel("API token").waitFor();
    await page.screenshot({ path: join(OUT, `login-1280-${theme}.png`) });
    await axeReady(page);
    const r = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")) })));
    results.axe[`login-1280-${theme}`] = r; axeTotal += r.length;
  }
  // ---------- EXP-7: first admin retires the bootstrap token; people, roles and API tokens through the UI ----------
  // Last on purpose: once a user exists the bootstrap token stops working, so everything above runs as bootstrap.
  await page.getByLabel("API token").fill(token);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.locator(".nav").waitFor();
  await page.goto(base + "/#/access");
  await page.locator("#fa-name").fill("alex");
  await page.locator("#fa-pass").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create admin and sign in" }).click();
  await page.locator('.side-foot .who[title^="alex · admin"]').waitFor({ timeout: 8000 });
  const bootNow = (await fetch(base + "/api/me", { headers: { authorization: "Bearer " + token } })).status;
  check("first admin signs in and the bootstrap token is retired", bootNow === 401, "bootstrap now HTTP " + bootNow);
  await page.goto(base + "/#/access");
  await page.locator("#nu-name").fill("sam");
  await page.locator("#nu-role").selectOption("approver");
  await page.locator("#nu-pass").fill("another long password");
  await page.getByRole("button", { name: "Add person" }).click();
  await page.locator("tr[data-user=sam]").waitFor({ timeout: 8000 });
  await page.getByRole("combobox", { name: "Role of sam" }).selectOption("analyst");
  await page.getByText("sam is now analyst").waitFor({ timeout: 8000 });
  const samLogin = await (await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "sam", password: "another long password" }) })).json();
  const samMe = await (await fetch(base + "/api/me", { headers: { authorization: "Bearer " + samLogin.token } })).json();
  check("added a person and changed their role from the UI", samMe.role === "analyst", JSON.stringify(samMe).slice(0, 80));
  await page.locator("#tk-name").fill("siem-forwarder");
  await page.getByRole("button", { name: "Mint token" }).click();
  const minted = (await page.locator(".modal pre.code").first().textContent()).trim();
  await page.screenshot({ path: join(OUT, "token-minted-1280-dark.png") });
  await page.keyboard.press("Escape");
  const tokMe = await fetch(base + "/api/me", { headers: { authorization: "Bearer " + minted } });
  const tokPerms = tokMe.ok ? (await tokMe.json()).permissions : [];
  check("minted token works with only the ticked scope", tokMe.ok && tokPerms.join(",") === "read", "perms " + tokPerms.join(","));
  await page.getByRole("button", { name: "Revoke siem-forwarder" }).click();
  await page.locator(".modal").getByRole("button", { name: "Revoke" }).click();
  await page.locator("tr[data-token=siem-forwarder] .b.bad").waitFor({ timeout: 8000 });
  const after = (await fetch(base + "/api/me", { headers: { authorization: "Bearer " + minted } })).status;
  check("revoked token is refused", after === 401, "HTTP " + after);
  // ---------- SANTO-EXP-1: case queue with live SLA clocks and a human-only escalate ----------
  await page.goto(base + "/#/cases");
  await page.locator("[data-queue] .li").first().waitFor({ timeout: 8000 });
  const qtxt = await page.locator("[data-queue] .li").first().textContent();
  check("case queue shows the SLA state in words, not colour alone", /(Breached|At risk|On track|No SLA)/.test(qtxt), qtxt.slice(0, 120));
  const qBefore = (await (await fetch(base + "/api/cases/queue", { headers: { authorization: "Bearer " + await page.evaluate(() => sessionStorage.getItem("hf-token")) } })).json())[0];
  await page.locator("[data-queue] .li").first().getByRole("button", { name: /^Escalate/ }).click();
  await page.locator("#esc-reason").fill("Customer data may be involved.");
  await page.locator(".modal").getByRole("button", { name: "Escalate", exact: true }).click();
  await page.getByText(/Severity raised/).waitFor({ timeout: 8000 });
  const qAfter = await (await fetch(base + "/api/cases/" + qBefore.id, { headers: { authorization: "Bearer " + await page.evaluate(() => sessionStorage.getItem("hf-token")) } })).json();
  const rank = ["low", "medium", "high", "critical"];
  check("escalate from the queue raises severity and records the reason", rank.indexOf(qAfter.severity) > rank.indexOf(qBefore.severity) || qBefore.severity === "critical", `${qBefore.severity} -> ${qAfter.severity}`);
  await page.goto(base + "/#/cases");
  await page.locator("[data-workload]").waitFor({ timeout: 8000 });
  const wl = await page.locator("[data-workload]").textContent();
  check("queue shows workload per person in plain numbers, no ranking words", /Unassigned: \d+/.test(wl) && !/(top|rank|leader|score|best)/i.test(wl), wl.slice(0, 80));
  await page.goto(base + "/#/settings");
  await page.getByRole("switch", { name: "Mute live notifications in quiet hours" }).click();
  await page.locator("#q-quiet\\.from").fill("23:00");
  await page.locator("#q-quiet\\.from").dispatchEvent("change");
  const qs = await page.evaluate(() => [localStorage.getItem("hf.quiet.on"), localStorage.getItem("hf.quiet.from")]);
  check("quiet hours are saved in this browser", qs[0] === "1" && qs[1] === "23:00", JSON.stringify(qs));
  // PAR-7: reports show the KPIs, the period switch re-queries, and the CSV downloads with the header (no token in a URL)
  await page.goto(base + "/#/reports");
  await page.locator("[data-testid=kpis]").waitFor({ timeout: 8000 });
  const kp = await page.locator("[data-testid=kpis]").textContent();
  check("reports show time-to-resolve, hours saved (labelled estimate) and AI cost", /Mean time to resolve/.test(kp) && /Hours saved/.test(kp) && /AI/.test(kp), kp.slice(0, 90));
  const waitingRow = await page.locator("tr", { hasText: "E2E agent investigation" }).innerText().catch(() => "");
  check("a workflow with only unfinished runs shows no success rate, not 0%", /not finished/i.test(waitingRow) && !/(^|[^0-9])0%/.test(waitingRow), waitingRow.replace(/\s+/g, " "));
  await page.locator("[data-testid=noise]").waitFor({ timeout: 8000 }).catch(() => {});
  const nz = await page.locator("[data-testid=noise]").innerText().catch(() => "");
  check("reports offers tuning suggestions and says nothing is muted", /Tuning suggestions/.test(nz) && /Nothing is muted/.test(nz), nz.replace(/\s+/g, " ").slice(0, 100));
  await page.getByRole("button", { name: "7 days" }).click();
  await page.waitForFunction(() => document.querySelector("button[aria-pressed=true]")?.textContent === "7 days", null, { timeout: 8000 });
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }), page.getByRole("button", { name: "Download CSV" }).click()]);
  check("reports CSV downloads as a file named for the period", dl.suggestedFilename() === "santo-metrics-7d.csv", dl.suggestedFilename());
  await page.goto(base + "/#/settings");
  await page.getByRole("switch", { name: "Mute live notifications in quiet hours" }).click();
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => localStorage.setItem("hf.theme", t), theme);
    for (const [w, hgt] of [[1280, 860], [375, 812]]) {
      await page.setViewportSize({ width: w, height: hgt });
      await page.goto(base + "/#/cases"); await page.reload(); await page.locator("[data-queue] .li").first().waitFor();
      await page.screenshot({ path: join(OUT, `case-queue-${w}-${theme}.png`), fullPage: true });
      results.screens.push(`case-queue-${w}-${theme}.png`);
      await axeReady(page);
      const r = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")) })));
      results.axe[`case-queue-${w}-${theme}`] = r; axeTotal += r.length;
      if (r.length) log("AXE", "case-queue", w, theme, r.map((v) => v.id).join(","));
    }
  }
  await page.goto(base + "/#/access");
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => localStorage.setItem("hf.theme", t), theme);
    for (const [w, hgt] of [[1280, 860], [375, 812]]) {
      await page.setViewportSize({ width: w, height: hgt });
      await page.reload(); await page.locator("tr[data-user=sam]").waitFor();
      await page.screenshot({ path: join(OUT, `access-admin-${w}-${theme}.png`), fullPage: true });
      results.screens.push(`access-admin-${w}-${theme}.png`);
      await axeReady(page);
      const r = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")) })));
      results.axe[`access-admin-${w}-${theme}`] = r; axeTotal += r.length;
      if (r.length) log("AXE", "access-admin", w, theme, r.map((v) => v.id).join(","));
    }
  }

  // ---------- SANTO-EXP-2: agent gate console, signed in as a named person ----------
  {
    const tok = await page.evaluate(() => sessionStorage.getItem("hf-token"));
    const ah = { authorization: "Bearer " + tok, "content-type": "application/json" };
    for (const b of [{ action: "case.read", resource: "cases/1" }, { action: "host.isolate", resource: "hosts/web-1" }, { action: "db.drop", resource: "db/prod/x" }])
      await fetch(base + "/api/ana/request", { method: "POST", headers: ah, body: JSON.stringify(b) });
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(base + "/#/celia"); await page.reload();
    await page.locator("[data-celia-decisions] tbody tr").first().waitFor({ timeout: 8000 });
    const dec = await page.locator("[data-celia-decisions]").innerText();
    check("agent gate lists decisions with the allow/deny/confirm word and the rule that fired", /allow/i.test(dec) && /deny/i.test(dec) && /confirm/i.test(dec) && /r\.no_prod_db/.test(dec), dec.slice(0, 90).replace(/\n/g, " "));
    check("agent gate shows the chain as verified", /Chain verified/i.test(await page.locator("[data-celia-verify]").innerText()));
    check("agent gate shows the policy review card", (await page.locator("[data-celia-lint]").count()) === 1);
    await page.locator("#gr-new").click();
    await page.locator("#gr-executor").fill("otto"); await page.locator("#gr-action").fill("host.isolate"); await page.locator("#gr-resource").fill("hosts/web-1");
    await page.getByRole("button", { name: "Review and issue" }).click();
    const conf = await page.locator(".modal").last().innerText();
    check("issuing a grant first states scope and expiry in a confirm", /ana may ask otto to host\.isolate on hosts\/web-1/.test(conf) && /15 minutes/.test(conf), conf.slice(0, 120).replace(/\n/g, " "));
    await page.getByRole("button", { name: "Issue grant", exact: true }).click();
    await page.locator("tr[data-grant]").first().waitFor({ timeout: 8000 });
    const row = await page.locator("tr[data-grant]").first().innerText();
    check("the new grant shows as Active with its approver and use count", /Active/i.test(row) && /alex/.test(row) && /0 of 1/.test(row), row.replace(/\s+/g, " "));
    for (const theme of ["light", "dark"]) {
      await page.evaluate((t) => localStorage.setItem("hf.theme", t), theme);
      for (const [w, hgt] of [[1280, 860], [375, 812]]) {
        await page.setViewportSize({ width: w, height: hgt });
        await page.reload(); await page.locator("tr[data-grant]").first().waitFor();
        await page.screenshot({ path: join(OUT, `celia-${w}-${theme}.png`), fullPage: true });
        results.screens.push(`celia-${w}-${theme}.png`);
        await axeReady(page);
        const r = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")) })));
        results.axe[`celia-${w}-${theme}`] = r; axeTotal += r.length;
        if (r.length) log("AXE", "celia", w, theme, r.map((v) => v.id).join(","));
      }
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.getByRole("button", { name: /^Revoke/ }).first().click();
    await page.getByRole("button", { name: "Revoke", exact: true }).last().click();
    await page.locator("tr[data-grant]", { hasText: "Revoked" }).waitFor({ timeout: 8000 });
    check("revoking a grant takes it out of Active", (await page.locator("tr[data-grant]", { hasText: "Active" }).count()) === 0);
    // ---------- SANTO-EXP-4: the handoff note is stored on the server and shown as text ----------
    await page.goto(base + "/#/cases"); await page.reload();
    await page.locator("#handoff-text").waitFor({ timeout: 8000 });
    await page.locator("#handoff-text").fill("<b>db lag</b>, watch case 12. Sleep well.");
    await page.locator("#handoff-save").click();
    await page.getByText("Saved by alex").waitFor({ timeout: 8000 });
    await page.reload(); await page.locator("#handoff-text").waitFor();
    check("handoff note persists on the server and keeps markup as plain text", (await page.locator("#handoff-text").inputValue()) === "<b>db lag</b>, watch case 12. Sleep well." && (await page.locator("[data-handoff] b").count()) === 0);
    check("handoff note attributes the author, no score or streak", /Last written by alex/.test(await page.locator("#handoff-meta").innerText()));
    // a non-admin (sam, analyst) must not see a false "Chain broken" alarm just because verifying needs the audit-export permission
    const samTok = (await (await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "sam", password: "another long password" }) })).json()).token;
    await page.evaluate((t) => sessionStorage.setItem("hf-token", t), samTok);
    await page.goto(base + "/#/celia"); await page.reload();
    await page.locator("[data-celia-verify]").waitFor({ timeout: 8000 });
    const sv = await page.locator("[data-celia-verify]").innerText();
    check("agent gate as an analyst says 'Not checked' instead of a false Chain broken alarm", /Not checked/i.test(sv) && !/Chain broken/i.test(sv), sv.replace(/\s+/g, " ").slice(0, 100));
    check("agent gate as an analyst hides the issue-grant button and says why", (await page.locator("#gr-new").count()) === 0 && /cannot issue or revoke grants/.test(await page.locator("[data-celia-grants]").innerText()));
    // the analyst can read the handoff note alex left (authz pins it to cases.write)
    await page.goto(base + "/#/cases"); await page.reload();
    await page.locator("#handoff-text").waitFor({ timeout: 8000 });
    check("handoff note as an analyst shows the note alex left", (await page.locator("#handoff-text").inputValue()).includes("db lag") && /alex/.test(await page.locator("#handoff-meta").innerText()));
  }

  // ---------- a viewer walks every screen: it reads, nothing breaks, and nothing is offered that the server would refuse ----------
  {
    const login = async (name, password) => (await (await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, password }) })).json()).token;
    const alex = { authorization: "Bearer " + await login("alex", "correct horse battery staple"), "content-type": "application/json" };
    await fetch(base + "/api/users", { method: "POST", headers: alex, body: JSON.stringify({ name: "vi", role: "viewer", password: "a viewer only password" }) });
    const vi = await login("vi", "a viewer only password");
    const firstId = async (p, key = "id") => ((await (await fetch(base + p, { headers: alex })).json())[0] || {})[key];
    const runId = await firstId("/api/runs?limit=1"), hkId = await firstId("/api/hooks"), wfId = await firstId("/api/workflows");
    const screens = ["home", "light", "briefing", "approvals", "runs", "runs/" + runId, "cases", "events", "reports", "hooks", "hooks/" + hkId, "power", "workflows", "workflows/" + wfId, "library", "tables", "audit", "celia", "learn", "access", "settings"];
    const vctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const v = await vctx.newPage();
    let current = "";
    const refused = [], pageErrors = [], broken = [], offered = [];
    v.on("response", (r) => { if (r.status() === 403) refused.push(current + " " + r.request().method() + " " + new URL(r.url()).pathname); });
    v.on("pageerror", (e) => pageErrors.push(current + " " + e));
    await v.goto(base + "/");
    await v.evaluate((t) => sessionStorage.setItem("hf-token", t), vi);
    // what only a role with a write permission can finish
    // "Mint token" is not here: every role may mint a token for itself (tokens.self). Filter chips such as "Rejected" are not actions.
    const writes = /^(Connect a tool|Connect a real tool|New workflow|Describe it, AI drafts it|Start blank|Save|Save and enable|Save changes|Store secret|Approve|Approve as .*|Reject|Open a case|Send|Send all .*|Send a sample.*|Run again from the start|Withdraw the link|Issue a grant|New grant|Add person|Escalate|Roll back.*|New table|Settings|Create .*|Delete.*|Rotate.*|Replay.*|Use this template|Install.*|Enable.*)$/;
    for (const name of screens) {
      current = name;
      await v.goto(base + "/#/" + name); await v.reload();
      await v.locator("#view h1, #view input#wf-name").first().waitFor({ timeout: 8000 }).catch(() => {});
      await v.waitForTimeout(500);
      const text = (await v.locator("main").first().innerText()).replace(/\s+/g, " ");
      const bad = /This page could not load|could not be loaded|HTTP 403|forbidden|undefined|\[object Object\]/i.exec(text);
      if (bad) broken.push(name + ": " + text.slice(Math.max(0, bad.index - 60), bad.index + 80));
      const live = await v.evaluate(() => [...document.querySelectorAll("#view button, #view input[type=submit], #view [role=switch]")].filter((b) => !b.disabled && b.getAttribute("aria-disabled") !== "true" && b.offsetParent !== null).map((b) => (b.getAttribute("role") === "switch" ? "switch:" + (b.getAttribute("aria-label") || "") : b.textContent.trim())));
      for (const label of [...new Set(live)]) if (writes.test(label) || /^switch:Workflow /.test(label)) offered.push(name + ": " + label);
    }
    // the event drawer, opened the way a viewer would from the briefing
    current = "event drawer";
    await v.goto(base + "/#/briefing"); await v.reload();
    await v.locator("[data-brief-row] button", { hasText: "Read the answer" }).first().click({ timeout: 8000 }).catch(() => {});
    await v.locator("[role=dialog]").waitFor({ timeout: 8000 }).catch(() => {});
    await v.waitForTimeout(700);
    const drawerText = (await v.locator("[role=dialog]").innerText().catch(() => "no drawer")).replace(/\s+/g, " ");
    if (/no drawer|could not be loaded|forbidden|HTTP 403|undefined/i.test(drawerText)) broken.push("event drawer: " + drawerText.slice(0, 200));
    for (const label of await v.evaluate(() => [...document.querySelectorAll("[role=dialog] button")].filter((b) => !b.disabled && b.offsetParent !== null).map((b) => b.textContent.trim()))) if (writes.test(label)) offered.push("event drawer: " + label);
    await v.keyboard.press("Escape");
    await v.goto(base + "/#/celia"); await v.reload();
    await v.locator("[data-testid=gate-not-yours]").waitFor({ timeout: 8000 }).catch(() => {});
    check("viewer: the agent gate says this role does not see agent requests, which is not the same as none", /not the same as there being none/.test(await v.locator("main").first().innerText()));
    check("viewer: every screen opens and reads, with no error text and no missing value", broken.length === 0 && pageErrors.length === 0, [...broken, ...pageErrors].slice(0, 8).join(" | "));
    check("viewer: no screen asks the server for something a viewer is refused", refused.length === 0, [...new Set(refused)].slice(0, 12).join(" | "));
    check("viewer: no screen offers a control that needs a write permission", offered.length === 0, offered.slice(0, 20).join(" | "));
    await v.goto(base + "/#/home"); await v.reload(); await v.waitForTimeout(600);
    await v.screenshot({ path: join(OUT, "viewer-home-1280.png"), fullPage: true });
    await vctx.close();

    // the two roles in between: whatever a screen asks for on their behalf, the server must be willing to answer
    await fetch(base + "/api/users", { method: "POST", headers: alex, body: JSON.stringify({ name: "pat", role: "approver", password: "an approver only password" }) });
    for (const [role, name, password] of [["analyst", "sam", "another long password"], ["approver", "pat", "an approver only password"]]) {
      const tok = await login(name, password);
      const rctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const r = await rctx.newPage();
      const no = [], sad = [];
      let at = "";
      r.on("response", (x) => { if (x.status() === 403) no.push(at + " " + new URL(x.url()).pathname); });
      r.on("pageerror", (e) => sad.push(at + " " + e));
      await r.goto(base + "/");
      await r.evaluate((t) => sessionStorage.setItem("hf-token", t), tok);
      for (const screen of screens) {
        at = screen;
        await r.goto(base + "/#/" + screen); await r.reload();
        await r.locator("#view h1, #view input#wf-name").first().waitFor({ timeout: 8000 }).catch(() => {});
        await r.waitForTimeout(350);
        const text = (await r.locator("main").first().innerText()).replace(/\s+/g, " ");
        const bad = /This page could not load|could not be loaded|HTTP 403|forbidden|undefined|\[object Object\]/i.exec(text);
        if (bad) sad.push(screen + ": " + text.slice(Math.max(0, bad.index - 60), bad.index + 80));
      }
      const mine = await (await fetch(base + "/api/me", { headers: { authorization: "Bearer " + tok } })).json();
      check(`${role}: every screen opens, nothing it asks for is refused, no error text`, mine.role === role && no.length === 0 && sad.length === 0, [mine.role, ...new Set(no), ...sad].slice(0, 10).join(" | "));
      await rctx.close();
    }
  }

  // ---------- PAR-10: a tenant's console talks only to that tenant ----------
  {
    const tctx = await browser.newContext(); const tp = await tctx.newPage();
    const asked = []; tp.on("request", (r) => { const p = new URL(r.url()).pathname; if (p.includes("/api/")) asked.push(p); });
    // an override saved by the default install must not steer a tenant's hook URLs
    await tctx.addInitScript(() => localStorage.setItem("hf.ingress", "http://default-override.invalid:1"));
    await tp.goto(base + "/t/acme/#token=" + acmeToken);
    const made = await (await fetch(base + "/t/acme/api/hooks", { method: "POST", headers: { authorization: "Bearer " + acmeToken, "content-type": "application/json" }, body: JSON.stringify({ name: "Acme only", auth: "none" }) })).json();
    await tp.goto(base + "/t/acme/#/hooks/" + made.id); await tp.reload();
    await tp.getByText("Acme only").first().waitFor({ timeout: 8000 }).catch(() => {});
    const text = await tp.locator("body").innerText();
    check("tenant console signs in and shows the tenant's own hook", !!acmeToken && !!made.id && /Acme only/.test(text), prov.status + " " + made.id);
    check("tenant console sends every request under its own prefix", asked.length > 2 && asked.every((p) => p.startsWith("/t/acme/api/")), [...new Set(asked.filter((p) => !p.startsWith("/t/acme/")))].slice(0, 4).join(" "));
    check("tenant console shows hook URLs under the tenant's ingress path", text.includes(`:${ingPort}/t/acme/hook/${made.id}`), (/https?:\S*\/hook\/\S+/.exec(text) || [""])[0]);
    check("tenant sign-in is stored apart from the default install's", await tp.evaluate(() => !!sessionStorage.getItem("hf-token/t/acme") && !sessionStorage.getItem("hf-token")));
    await tp.screenshot({ path: join(OUT, "tenant-hook-1280-light.png") });
    await tctx.close();
    // a tenant's own person signs in by name and password, in a browser that has never held a token
    const secretWords = "correct horse battery staple";
    const madeUser = await fetch(base + "/t/acme/api/users", { method: "POST", headers: { authorization: "Bearer " + acmeToken, "content-type": "application/json" }, body: JSON.stringify({ name: "acme-admin", role: "admin", password: secretWords }) });
    const pctx = await browser.newContext(); const pp = await pctx.newPage();
    const sentTo = []; pp.on("request", (r) => { const p = new URL(r.url()).pathname; if (p.includes("/api/")) sentTo.push(p); });
    await pp.goto(base + "/t/acme/");
    const byPassword = pp.getByRole("button", { name: "Name and password" });
    await byPassword.click({ timeout: 8000 }).catch(() => {});
    await pp.locator("#lg-name").fill("acme-admin", { timeout: 8000 }).catch(() => {});
    await pp.locator("#lg-pass").fill(secretWords, { timeout: 8000 }).catch(() => {});
    await pp.getByRole("button", { name: "Sign in", exact: true }).click({ timeout: 8000 }).catch(() => {});
    const signedIn = await pp.locator('[title^="acme-admin · admin"]').first().waitFor({ state: "attached", timeout: 10000 }).then(() => true, () => false);
    const kept = await pp.evaluate(() => ({ tenant: !!sessionStorage.getItem("hf-token/t/acme"), other: !!sessionStorage.getItem("hf-token") }));
    check("tenant console: its own person signs in with a password, every request under the tenant's prefix", madeUser.status === 201 && signedIn && kept.tenant && !kept.other && sentTo.includes("/t/acme/api/login") && sentTo.every((p) => p.startsWith("/t/acme/api/")),
      JSON.stringify({ made: madeUser.status, signedIn, kept, outside: [...new Set(sentTo.filter((p) => !p.startsWith("/t/acme/")))].slice(0, 4) }));
    const elsewhere = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "acme-admin", password: secretWords }) });
    check("that name and password do not open the default install", elsewhere.status === 401, String(elsewhere.status));
    await pctx.close();
  }
  // ---------- agent gate: a failed request is not an empty answer ----------
  {
    // the signed-in page (the bootstrap token is retired by now); only these three requests are made to fail
    const gate = /\/api\/celia\/(decisions|grants|lint)/;
    const errorsBefore = consoleErrors.length;
    await page.route(gate, (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await page.goto(base + "/#/celia"); await page.reload();
    await page.locator("[data-celia-lint]").waitFor({ timeout: 8000 }).catch(() => {});
    const t = await page.locator("body").innerText();
    check("agent gate: failed requests say not loaded, never none", (t.match(/could not be loaded/g) || []).length === 3 && !/No warnings|No grants yet|No decisions yet/.test(t), t.replace(/\s+/g, " ").slice(0, 300));
    await page.screenshot({ path: join(OUT, "celia-not-loaded-1280-light.png"), fullPage: true });
    await page.unroute(gate);
    // the browser logs each forced 500; drop exactly those, so any other error from this screen still fails the run
    const added = consoleErrors.splice(errorsBefore);
    consoleErrors.push(...added.filter((m) => !/status of 500/.test(m)));
  }
  // ---------- the pending list failing to load must never read as "nothing is waiting" ----------
  {
    const errorsBefore = consoleErrors.length, pending = /\/api\/approvals\?status=pending/;
    await page.evaluate(() => localStorage.setItem("hf.approvals.tab", "pending"));
    await page.route(pending, (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    for (const [name, hash] of [["approvals", "#/approvals"], ["home", "#/home"]]) {
      await page.goto(base + "/" + hash); await page.reload();
      await page.getByText("could not be loaded", { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
      const t = await page.locator("main").first().innerText().catch(() => "");
      check(`failed pending list on ${name}: says not loaded, never nothing waiting`, /Pending approvals could not be loaded/.test(t) && !/Inbox zero|Nothing is waiting on you|No approval is waiting|none pending|Pending \(0\)/i.test(t), t.replace(/\s+/g, " ").slice(0, 200));
      await page.screenshot({ path: join(OUT, `pending-not-loaded-${name}-1280-light.png`) });
    }
    await page.unroute(pending);
    const list = /\/api\/workflows$/;
    await page.route(list, (r) => (r.request().method() === "GET" ? r.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : r.continue()));
    for (const [name, hash, never] of [["workflows", "#/workflows", /No workflows yet/], ["hooks", "#/hooks", /No tools connected yet/], ["one workflow", "#/workflows/e2e-body", /not found|may have been/i]]) {
      await page.goto(base + "/" + hash); await page.reload();
      await page.getByText("could not be loaded", { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
      const t = await page.locator("main").first().innerText().catch(() => "");
      check(`failed lists on ${name}: says not loaded, never none or removed`, /could not be loaded/.test(t) && !never.test(t), t.replace(/\s+/g, " ").slice(0, 200));
    }
    await page.unroute(list);
    const added = consoleErrors.splice(errorsBefore);
    consoleErrors.push(...added.filter((m) => !/status of 500/.test(m)));
  }
  // ---------- one failed request each: the screen says which part is missing ----------
  {
    const errorsBefore = consoleErrors.length;
    const cases = [
      ["library", /\/api\/(packs|templates)$/, "#/library", async (t) => /The playbook gallery could not be loaded/.test(t) && /Integration packs could not be loaded/.test(t) && !/None are loaded yet/.test(t)],
      ["tokens", /\/api\/tokens$/, "#/access", async (t) => /Your API tokens could not be loaded/.test(t) && !/No API tokens yet/.test(t)],
      ["rollback list", /\/api\/runs\/[^/]+\/compensations$/, "#/runs/" + agentRunId, async (t) => /Reversible actions could not be loaded/.test(t)],
      ["approval without its run", /\/api\/runs\/[^/?]+$/, "#/approvals", async (t) => /What approving would do could not be loaded/.test(t) && !/IF YOU APPROVE/i.test(t)],
    ];
    await page.evaluate(() => localStorage.setItem("hf.approvals.tab", "pending"));
    for (const [name, url, hash, ok] of cases) {
      const only = (r) => (r.request().method() === "GET" ? r.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : r.continue());
      await page.route(url, only);
      await page.goto(base + "/" + hash); await page.reload();
      await page.getByText("could not be loaded", { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
      const t = await page.locator("main").first().innerText().catch(() => "");
      check(`one failed request (${name}) is said, not shown as empty`, await ok(t), t.replace(/\s+/g, " ").slice(0, 260));
      await page.unroute(url);
    }
    const added = consoleErrors.splice(errorsBefore);
    consoleErrors.push(...added.filter((m) => !/status of 500/.test(m)));
  }
  results.axe_violations = axeTotal;
  check("no horizontal overflow on any page (1280 and 375)", overflows.length === 0, overflows.join(", "));
  check("axe: 0 violations on every page, light and dark", axeTotal === 0, axeTotal + " violations");
  check("no stray null/undefined text on any page, drawer, wizard or builder", strays.length === 0, [...new Set(strays)].slice(0, 5).join(" | "));
  check("no console errors", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
} catch (e) {
  results.failed = true;
  results.error = String(e && e.stack || e);
  log("ERROR", results.error);
  try { await page.screenshot({ path: join(OUT, "FAILURE.png") }); log("overlay text:", (await page.locator(".scrim").first().innerText({ timeout: 2000 }).catch(() => "none")).slice(0, 300).replace(/\n/g, " | ")); } catch { /* page gone */ }
} finally {
  if (browser) await browser.close();
  srv.kill();
  writeFileSync(join(OUT, "e2e.json"), JSON.stringify(results, null, 2));
  try { rmSync(data, { recursive: true, force: true }); } catch { /* windows may hold the db briefly */ }
  const pass = results.checks.filter((c) => c.ok).length;
  console.log(`[e2e] ${results.failed ? "RED" : "GREEN"} ${pass}/${results.checks.length} checks, ${results.screens.length} screenshots, axe ${results.axe_violations ?? "n/a"} -> ${OUT}`);
  process.exit(results.failed ? 1 : 0);
}
