// Generate REQUIREMENTS.md from docs/REQUIREMENTS.json (the in-app checklist), so the two never drift.
//   node scripts/requirements-md.ts
import { readFileSync, writeFileSync } from 'node:fs';

interface Item { id: string; section: string; text: string; status: string; evidence: string }
const data = JSON.parse(readFileSync(new URL('../docs/REQUIREMENTS.json', import.meta.url), 'utf8')) as { updated: string; legend: Record<string, string>; items: Item[] };
const icon: Record<string, string> = { verified: '✅ verified', implemented: '🟦 implemented', blocked: '⛔ blocked', deferred: '⏸ deferred' };
const count = (s: string) => data.items.filter((i) => i.status === s).length;
const lines = [
  '# Requirements checklist',
  '',
  `Generated from \`docs/REQUIREMENTS.json\` (also shown in the app under **Requirements**). Updated ${data.updated}.`,
  '',
  `**${count('verified')} verified · ${count('implemented')} implemented, not yet verified · ${count('blocked')} blocked · ${count('deferred')} deferred** (${data.items.length} total)`,
  '',
  ...Object.entries(data.legend).map(([k, v]) => `- ${icon[k]} — ${v}`),
  '',
];
let section = '';
for (const it of data.items) {
  if (it.section !== section) { section = it.section; lines.push(`## ${section}`, '', '| # | Requirement | Status | Evidence |', '|---|---|---|---|'); }
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  lines.push(`| ${it.id} | ${esc(it.text)} | ${icon[it.status] ?? it.status} | ${esc(it.evidence)} |`);
  const next = data.items[data.items.indexOf(it) + 1];
  if (!next || next.section !== section) lines.push('');
}
writeFileSync(new URL('../REQUIREMENTS.md', import.meta.url), lines.join('\n'));
console.log(`REQUIREMENTS.md: ${data.items.length} items`);
