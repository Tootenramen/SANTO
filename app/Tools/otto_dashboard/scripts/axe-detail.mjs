import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
const AXE = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
for (const [theme, views] of [['light', ['overview', 'activity', 'board', 'knowledge', 'verification', 'assistant']]]) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, bypassCSP: true });
  await ctx.addInitScript((t) => localStorage.setItem('ottomc.theme', JSON.stringify(t)), theme);
  const page = await ctx.newPage();
  for (const v of views) {
    await page.goto('about:blank');
    await page.goto(`http://127.0.0.1:4719/?nosetup=1#/${v}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(2500);
    await page.addScriptTag({ content: AXE });
    const out = await page.evaluate(async () => {
      const r = await window.axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map((x) => ({ id: x.id, nodes: x.nodes.slice(0, 3).map((n) => ({ target: n.target.join(' '), html: n.html.slice(0, 160), msg: (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 220) })) }));
    });
    console.log(`== ${theme} ${v}`);
    for (const x of out) for (const n of x.nodes) console.log(`  [${x.id}] ${n.target}\n     html: ${n.html}\n     ${n.msg}`);
  }
  await ctx.close();
}
await browser.close();
