import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Saved/otto_cost.csv: one row per finished session (Tools/otto_cost.py). Columns:
// timestamp,category,session,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,usd_estimate
// usd_estimate is 0 until Tools/otto_pricing.json has a price for the model: the app says "unpriced", never a guess.

export interface CostCategory { category: string; sessions: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }
export interface CostSummary {
  present: boolean; sessions: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number; priced: boolean;
  byCategory: CostCategory[]; last: string | null; file: string;
}

export function readCost(root: string): CostSummary {
  const file = join(root, 'Saved', 'otto_cost.csv');
  const empty: CostSummary = { present: false, sessions: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0, priced: false, byCategory: [], last: null, file };
  if (!existsSync(file)) return empty;
  let text = '';
  try { text = readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return empty; }
  const rows = text.split(/\r?\n/).filter(Boolean);
  const head = (rows.shift() ?? '').split(',');
  const at = (n: string) => head.indexOf(n);
  const per = new Map<string, CostCategory>();
  const out: CostSummary = { ...empty, present: true };
  for (const r of rows) {
    const c = r.split(',');
    const num = (n: string) => Number(c[at(n)]) || 0;
    const cat = c[at('category')] || '-';
    const e = per.get(cat) ?? { category: cat, sessions: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0 };
    e.sessions++; e.input += num('input_tokens'); e.output += num('output_tokens'); e.cacheRead += num('cache_read_tokens'); e.cacheWrite += num('cache_write_tokens'); e.usd += num('usd_estimate');
    per.set(cat, e);
    out.sessions++; out.input += num('input_tokens'); out.output += num('output_tokens'); out.cacheRead += num('cache_read_tokens'); out.cacheWrite += num('cache_write_tokens'); out.usd += num('usd_estimate');
    out.last = c[at('timestamp')] || out.last;
  }
  out.usd = Math.round(out.usd * 10000) / 10000;
  out.priced = out.usd > 0;
  out.byCategory = [...per.values()].sort((a, b) => b.input + b.output - (a.input + a.output));
  return out;
}
