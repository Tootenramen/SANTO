import os, re, sys
os.chdir(sys.argv[1])


def rd(p):
    return open(p, encoding='utf-8', newline='').read()


def wr(p, t):
    open(p, 'w', encoding='utf-8', newline='').write(t)


# ---- server: a reader for Saved/otto_cost.csv (written by Tools/otto_cost.py after each cycle)
wr('server/sources/cost.ts', """import { existsSync, readFileSync } from 'node:fs';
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
  try { text = readFileSync(file, 'utf8').replace(/^\\uFEFF/, ''); } catch { return empty; }
  const rows = text.split(/\\r?\\n/).filter(Boolean);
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
""")

# ---- route
p = 'server/http/api-ops.ts'
t = rd(p)
if "from '../sources/cost.ts'" not in t:
    t = t.replace("import { PlanRequest } from '../actions/actions.ts';", "import { PlanRequest } from '../actions/actions.ts';\nimport { readCost } from '../sources/cost.ts';")
t = t.replace("  // ============================================================ VERIFICATION\n",
              "  // ============================================================ COST\n  r.get('/api/cost', () => readCost(s.config.project.root));\n\n  // ============================================================ VERIFICATION\n", 1)
wr(p, t)

# ---- board: a Cost tab
p = 'web/src/views/operation/HomeBoard.tsx'
t = rd(p)
t = t.replace("const TABS = [['feed', 'Feed'], ['waiting', 'Waiting'], ['trouble', 'Trouble'], ['proof', 'Proof']] as const;",
              "const TABS = [['feed', 'Feed'], ['waiting', 'Waiting'], ['trouble', 'Trouble'], ['proof', 'Proof'], ['cost', 'Cost']] as const;")
t = t.replace("interface Milestone { kind: string; done: number; total: number }",
              "interface Milestone { kind: string; done: number; total: number }\ninterface CostData { present: boolean; sessions: number; input: number; output: number; cacheRead: number; usd: number; priced: boolean; byCategory: Array<{ category: string; sessions: number; input: number; output: number; usd: number }> }\nconst tok = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n)));")
t = t.replace("  const boot = useApi<{ projectName: string; projectRoot: string }>('/api/bootstrap');",
              "  const boot = useApi<{ projectName: string; projectRoot: string }>('/api/bootstrap');\n  const cost = useApi<CostData>('/api/cost', { refreshOn: ['otto'], debounceMs: 2000, intervalMs: 60_000 });")
t = t.replace("const counts: Record<Tab, number> = { feed: timeline.length, waiting: items.length, trouble: trouble.length, proof: proofs.length };",
              "const counts: Record<Tab, number> = { feed: timeline.length, waiting: items.length, trouble: trouble.length, proof: proofs.length, cost: cost.data?.sessions ?? 0 };")
t = t.replace("          )) : <div className=\"ob-empty\">No proof files yet. Run <b>python Tools/otto_selfcheck.py</b>.</div>)}\n",
"""          )) : <div className="ob-empty">No proof files yet. Run <b>python Tools/otto_selfcheck.py</b>.</div>)}
          {tab === 'cost' && (!cost.data?.present ? <div className="ob-empty">No cost data yet. <b>Tools/otto_cost.py</b> writes Saved/otto_cost.csv after each cycle.</div> : (
            <>
              <div className="ob-row"><span className="no">ALL</span><span className="tx">{cost.data.sessions} session{cost.data.sessions === 1 ? '' : 's'} · {tok(cost.data.input)} in · {tok(cost.data.output)} out · {tok(cost.data.cacheRead)} cache read<small>{cost.data.priced ? `estimated $${cost.data.usd.toFixed(2)}` : 'unpriced: fill Tools/otto_pricing.json with the models you run'}</small></span><span className={`ob-b ${cost.data.priced ? 'ok' : 'warn'}`}>{cost.data.priced ? `$${cost.data.usd.toFixed(2)}` : 'unpriced'}</span></div>
              {cost.data.byCategory.map((c, i) => (
                <div key={c.category} className="ob-row"><span className="no">{pad3(i + 1)}</span><span className="tx">{c.category}<small>{c.sessions} session{c.sessions === 1 ? '' : 's'} · {tok(c.input)} in · {tok(c.output)} out</small></span><span className="ob-b">{cost.data!.priced ? `$${c.usd.toFixed(2)}` : '-'}</span></div>
              ))}
            </>
          ))}
""")
wr(p, t)
print("cost wired")
