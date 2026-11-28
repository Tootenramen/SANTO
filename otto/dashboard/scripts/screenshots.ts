/// <reference lib="dom" />
// Screenshots of every view with real data (dark + light), an axe-core WCAG 2.2 AA scan per view,
// a keyboard focus-visibility walk, a reduced-motion check, and UI time-to-interactive.
// Uses the locally installed Microsoft Edge (no browser download). The service must be running.
//   node scripts/screenshots.ts
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = process.env.OTTO_MC_URL ?? 'http://127.0.0.1:4719';
const OUT = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
const AXE = readFileSync(fileURLToPath(new URL('../node_modules/axe-core/axe.min.js', import.meta.url)), 'utf8');
const VIEWS = ['overview', 'otto', 'otto?node=worker:combat', 'activity', 'decisions', 'journal', 'board', 'roadmap', 'knowledge', 'git', 'verification', 'agents', 'artifacts', 'assistant', 'search?q=RootMotion', 'requirements', 'settings', 'report'];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const summary: Record<string, unknown> = { base: BASE, at: new Date().toISOString(), themes: {} };

for (const theme of ['dark', 'light'] as const) {
  // bypassCSP only lets the harness inject axe-core; the app's own strict CSP (script-src 'self') stays in force for real use
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, deviceScaleFactor: 1, bypassCSP: true });
  // the key the app reads today (App.tsx). The old key 'ottomc.theme' no longer switches anything, so a run that
  // set it scanned the default theme twice and called one of them dark.
  await ctx.addInitScript((t) => { try { localStorage.setItem('ottomc.theme4', JSON.stringify(t)); } catch { /* ignore */ } }, theme);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  const perTheme: Record<string, unknown> = {};
  for (const v of VIEWS) {
    const name = v.replace(/[?=&:]/g, '_');
    try {
      const t0 = Date.now();
      // a full navigation per view (hash-only changes would reuse the page and hide load time)
      await page.goto('about:blank');
      await page.goto(`${BASE}/?nosetup=1#/${v}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main h1, article h1', { state: 'attached', timeout: 20_000 });
      const interactiveMs = Date.now() - t0;
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `${OUT}${theme}-${name}.png`, fullPage: false });
      await page.addScriptTag({ content: AXE });
      const axe = await page.evaluate(async () => {
        const r = await (window as unknown as { axe: { run(o: unknown): Promise<{ violations: Array<{ id: string; impact: string; nodes: unknown[]; help: string }> }> } }).axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
        return r.violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.length, help: x.help }));
      });
      perTheme[name] = { interactiveMs, axeViolations: axe };
    } catch (e) {
      perTheme[name] = { error: (e as Error).message.split('\n')[0] };
      await page.screenshot({ path: `${OUT}${theme}-${name}-ERROR.png` }).catch(() => {});
    }
  }
  // keyboard walk on Overview: every focused element must show a visible focus indicator
  await page.goto(`${BASE}/?nosetup=1#/overview`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1');
  await page.waitForTimeout(1500);
  let visible = 0; let total = 0; const invisible: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
      return { ring, label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40) };
    });
    if (!f) continue;
    total++; if (f.ring) visible++; else invisible.push(f.label);
  }
  perTheme.keyboard = { focusedElements: total, withVisibleFocus: visible, withoutVisibleIndicator: invisible };
  perTheme.consoleErrors = errors;
  (summary.themes as Record<string, unknown>)[theme] = perTheme;
  await ctx.close();
}

// reduced motion: animations collapse to ~0 ms
const rm = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const rp = await rm.newPage();
await rp.goto(`${BASE}/?nosetup=1#/overview`, { waitUntil: 'domcontentloaded' });
await rp.waitForSelector('h1');
summary.reducedMotion = await rp.evaluate(() => { const el = document.querySelector('.panel') as HTMLElement; const s = getComputedStyle(el); return { transitionDuration: s.transitionDuration, animationDuration: s.animationDuration }; });
// mobile review mode: no page-wide horizontal scroll
const mb = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mp = await mb.newPage();
const mobile: Record<string, boolean> = {};
for (const v of ['overview', 'decisions', 'journal', 'activity']) {
  await mp.goto(`${BASE}/?nosetup=1#/${v}`, { waitUntil: 'domcontentloaded' });
  await mp.waitForSelector('h1');
  await mp.waitForTimeout(1500);
  mobile[v] = await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  if (v === 'overview') await mp.screenshot({ path: `${OUT}mobile-overview.png` });
}
summary.mobileNoHorizontalScroll = mobile;
await browser.close();
writeFileSync(`${OUT}summary.json`, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2).slice(0, 6000));
