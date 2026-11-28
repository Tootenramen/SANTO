// QA-1: browser quality gate for the operator console. Real server (temp data dir, seeded), real Edge via Playwright.
// Selector-agnostic on purpose: the console is being redesigned (EXP-0), so this discovers routes from the page itself.
// For every route x theme (light, dark) x viewport (1280, 375): axe-core scan (WCAG 2.x A/AA), screenshot, horizontal
// overflow, console errors and failed requests. Plus a keyboard walk: every Tab stop is visible and shows a focus indicator.
// Usage: node --disable-warning=ExperimentalWarning qa/browser/console.e2e.ts [--headed] [--out <dir>]
// Evidence: Saved/qa/<stamp>/ or --out (screens/*.png, axe.json, failures.json, SUMMARY.md). Exit 0 only when every check passes.
// failures.json is what the QA-5 gate (tests/browser_gate.test.ts) triages against qa/browser/known.json.
// Dependencies: playwright-core and axe-core are borrowed from Mission Control's node_modules, like web/e2e/run.mjs (no install here).
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../server/app.ts";
import type { Failure } from "./triage.ts";

const root = join(import.meta.dirname, "..", "..");
// HF_PW_NODE_MODULES overrides the location when the gate runs from a git-archive export.
const NM = process.env.HF_PW_NODE_MODULES ?? join(root, "Tools", "otto_dashboard", "node_modules");
// untyped borrow; the browser API surface used here is small
type Page = any;
const { chromium } = createRequire(join(NM, "x.js"))("playwright-core");
const AXE = readFileSync(join(NM, "axe-core", "axe.min.js"), "utf8");
type AxeViolation = { id: string; impact: string; help: string; nodes: { target: string[] }[] };
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const outAt = process.argv.indexOf("--out");
const out = outAt > 0 && process.argv[outAt + 1] ? process.argv[outAt + 1]! : join(root, "Saved", "qa", stamp);
mkdirSync(join(out, "screens"), { recursive: true });
const THEMES = ["light", "dark"] as const;
const VIEWPORTS = [{ name: "1280", width: 1280, height: 800 }, { name: "375", width: 375, height: 812 }];

const freePort = () => new Promise<number>((res) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });

/** Seed a realistic data dir so pages render real rows, not only empty states. */
function seed(dataDir: string) {
  const app = createApp({ dataDir });
  const hook = app.createHook({ name: "EDR alerts" });
  app.saveWorkflow({ id: "triage", name: "Triage EDR alert", trigger: { hook: hook.id }, steps: [
    { id: "ai", type: "ai", instruction: "Triage this security event. Reply as JSON with summary, severity, indicators.", input: "{{ event.body }}", expect_keys: ["severity", "summary"] },
    { id: "ok", type: "approval", message: "Open a case for {{ event.body.host }}?" },
    { id: "case", type: "case", title: "EDR: {{ event.body.rule }} on {{ event.body.host }}", severity: "high" },
  ] });
  const h = app.ingress.hook(hook.id)!;
  for (let i = 0; i < 3; i++) {
    const body = Buffer.from(JSON.stringify({ rule: "Suspicious PowerShell", host: `wks-0${i}`, user: { email: `analyst${i}@corp.example` }, severity: "high" }));
    app.ingress.ingest(h, { method: "POST", contentType: "application/json", query: {}, headers: {}, body, authReason: "seed", source: "seed" });
  }
  return app;
}

async function main() {
  const dataDir = mkdtempSync(join(tmpdir(), "santo-qa-"));
  const seeded = seed(dataDir);
  await seeded.engine.idle();
  seeded.db.close();
  const [ip, ap] = [await freePort(), await freePort()];
  const srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(root, "server", "main.ts"), "--data", dataDir, "--ingress-port", String(ip), "--admin-port", String(ap)], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let srvLog = "";
  srv.stdout.on("data", (c) => (srvLog += c)); srv.stderr.on("data", (c) => (srvLog += c));
  const base = `http://127.0.0.1:${ap}/`;
  for (let i = 0; i < 100 && !srvLog.includes("token"); i++) await new Promise((r) => setTimeout(r, 100));
  const token = readFileSync(join(dataDir, "api.token"), "utf8").trim();

  const browser = await chromium.launch({ channel: "msedge", headless: !process.argv.includes("--headed") });
  const failures: string[] = [];
  const found: Failure[] = [];
  const fail = (f: Failure, text: string) => { found.push(f); failures.push(text); };
  const axeAll: Record<string, unknown>[] = [];
  const rows: string[] = [];
  try {
    for (const theme of THEMES) for (const vp of VIEWPORTS) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, colorScheme: theme, reducedMotion: "reduce" });
      // Sign in the way the console's own token login does (sessionStorage "hf-token"); the login form is covered by web/e2e/run.mjs.
      await ctx.addInitScript(([t, tok]: string[]) => { try { localStorage.setItem("hf.theme", t!); sessionStorage.setItem("hf-token", tok!); } catch { /* storage blocked */ } }, [theme, token]);
      const page: Page = await ctx.newPage();
      const errors: string[] = [];
      page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error") errors.push(m.text()); });
      page.on("pageerror", (e: Error) => errors.push(`pageerror: ${e.message}`));
      // Navigating away aborts the SSE stream and in-flight polls: that is not a defect.
      page.on("requestfailed", (r: { url(): string; failure(): { errorText: string } | null }) => { const why = r.failure()?.errorText ?? ""; if (!/\/api\/stream/.test(r.url()) && !/ERR_ABORTED/.test(why)) errors.push(`requestfailed: ${r.url()} ${why}`); });
      await page.goto(base);
      await page.locator(".nav").waitFor({ timeout: 10_000 }).catch(() => fail({ kind: "signin", route: "#/", theme, viewport: vp.name, detail: "no .nav" }, `[${theme}/${vp.name}] console did not sign in with the bootstrap token`));
      await applyTheme(page, theme);
      const routes = await discoverRoutes(page);
      if (!routes.length) fail({ kind: "routes", route: "#/", theme, viewport: vp.name, detail: "none" }, `[${theme}/${vp.name}] no routes discovered (expected links with href="#/...")`);
      for (const route of routes.length ? routes : ["#/"]) {
        errors.length = 0;
        await page.goto(base + route);
        await applyTheme(page, theme);
        await page.waitForTimeout(600);
        const tag = `${route.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home"}-${theme}-${vp.name}`;
        await page.screenshot({ path: join(out, "screens", `${tag}.png`), fullPage: true });
        await page.evaluate(AXE);
        const axe: { violations: AxeViolation[] } = await page.evaluate(() => (window as unknown as { axe: { run(d: unknown, o: unknown): Promise<unknown> } }).axe.run(document,
          { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] }));
        axeAll.push({ route, theme, viewport: vp.name, violations: axe.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => n.target.join(" ")).slice(0, 10) })) });
        for (const v of axe.violations) fail({ kind: "axe", route, theme, viewport: vp.name, detail: v.id }, `[${tag}] axe ${v.id} (${v.impact}): ${v.help} x${v.nodes.length} e.g. ${v.nodes[0]?.target.join(" ")}`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 1) fail({ kind: "overflow", route, theme, viewport: vp.name, detail: `${overflow}px`, px: overflow }, `[${tag}] horizontal overflow ${overflow}px`);
        for (const e of errors) fail({ kind: "console", route, theme, viewport: vp.name, detail: e.slice(0, 300) }, `[${tag}] console: ${e.slice(0, 300)}`);
        rows.push(`| ${route} | ${theme} | ${vp.name} | ${axe.violations.length} | ${overflow > 1 ? overflow + "px" : "ok"} | ${errors.length} |`);
      }
      if (vp.name === "1280") {
        await page.goto(base + (routes[0] ?? "#/"));
        await applyTheme(page, theme);
        await page.waitForTimeout(400);
        const kb = await keyboardWalk(page);
        writeFileSync(join(out, `keyboard-${theme}.json`), JSON.stringify(kb, null, 2));
        for (const f of kb.problems) fail({ kind: "keyboard", route: routes[0] ?? "#/", theme, viewport: "1280", detail: f }, `[keyboard ${theme}] ${f}`);
        rows.push(`| keyboard walk | ${theme} | 1280 | - | ${kb.stops} stops | ${kb.problems.length} problems |`);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    srv.kill();
  }
  writeFileSync(join(out, "axe.json"), JSON.stringify(axeAll, null, 2));
  writeFileSync(join(out, "failures.json"), JSON.stringify({ pages: rows.length, failures: found }, null, 2));
  const verdict = failures.length ? "RED" : "GREEN";
  const md = [`# QA-1 console browser gate: ${verdict}`, "", `time: ${new Date().toISOString()}  url: ${base}  browser: Edge (Playwright channel msedge)`, "",
    "| route | theme | viewport | axe violations | overflow | console errors |", "|---|---|---|---|---|---|", ...rows, "",
    `## Failures (${failures.length})`, "", ...failures.map((f) => `- ${f}`), ""].join("\n");
  writeFileSync(join(out, "SUMMARY.md"), md);
  console.log(md.split("## Failures")[0]);
  console.log(`failures: ${failures.length}${failures.length ? "\n" + failures.slice(0, 40).map((f) => "  " + f).join("\n") : ""}`);
  console.log(`evidence: ${out}`);
  process.exitCode = failures.length ? 1 : 0;
}

/** Force the theme under test through the documented data-theme attribute (and the stored preference). */
async function applyTheme(page: Page, theme: string) {
  await page.evaluate((t) => {
    const el = document.documentElement;
    if (el.dataset.theme !== t) { el.dataset.theme = t; try { localStorage.setItem("hf.theme", t); } catch { /* blocked */ } }
  }, theme);
}

async function discoverRoutes(page: Page): Promise<string[]> {
  await page.waitForTimeout(300);
  const hrefs = await page.$$eval("a[href^='#/']", (as) => as.map((a) => a.getAttribute("href")!));
  return [...new Set(hrefs.map((h) => (/^#\/[a-z]+/.exec(h) ?? [h])[0]!))].slice(0, 20);
}

/** Tab through the page: every stop must be a visible element with a visible focus indicator; no trap. */
async function keyboardWalk(page: Page) {
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
  const problems: string[] = [];
  const seen: string[] = [];
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    const s = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const ring = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow !== "" && cs.boxShadow !== "none");
      const id = `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.getAttribute("aria-label") ? `[${el.getAttribute("aria-label")}]` : ""}:${(el.textContent ?? "").trim().slice(0, 30)}`;
      return { id, visible: r.width > 0 && r.height > 0 && cs.visibility !== "hidden", ring };
    });
    if (!s) continue;
    if (seen.length && s.id === seen[0]) break; // wrapped around to the first stop: no trap
    if (seen.length >= 4 && seen.slice(-4).every((x) => x === s.id)) { problems.push(`focus trap at ${s.id}`); break; }
    seen.push(s.id);
    if (!s.visible) problems.push(`focus lands on an invisible element: ${s.id}`);
    if (!s.ring) problems.push(`no visible focus indicator: ${s.id}`);
  }
  if (seen.length < 3) problems.push(`only ${seen.length} tab stops reached`);
  return { stops: seen.length, order: seen, problems };
}

await main();
