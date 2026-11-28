import os, sys
os.chdir(sys.argv[1])


def rd(p):
    return open(p, encoding='utf-8', newline='').read()


def wr(p, t):
    open(p, 'w', encoding='utf-8', newline='').write(t)


wr('server/sources/lanes.ts', """import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The registered lanes, straight from Tools/otto_categories.json. Known the instant the app starts, so the home
// board can show every lane as "queued" before the machine reader has made its first poll.

export interface Lane { id: string; label: string; agent: string | null; focus: string }

export function readLanes(root: string): Lane[] {
  const f = join(root, 'Tools', 'otto_categories.json');
  if (!existsSync(f)) return [];
  try {
    const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\\uFEFF/, '')) as { categories?: Array<Record<string, unknown>> };
    return (j.categories ?? []).map((c) => ({
      id: String(c.id ?? ''), label: String(c.label ?? c.id ?? ''), agent: c.agent ? String(c.agent) : null, focus: String(c.focus ?? '').slice(0, 240),
    })).filter((c) => c.id);
  } catch { return []; }
}
""")

p = 'server/http/api-ops.ts'
t = rd(p)
if "from '../sources/lanes.ts'" not in t:
    t = t.replace("import { readCost } from '../sources/cost.ts';", "import { readCost } from '../sources/cost.ts';\nimport { readLanes } from '../sources/lanes.ts';")
t = t.replace("  r.get('/api/cost', () => readCost(s.config.project.root));\n", "  r.get('/api/cost', () => readCost(s.config.project.root));\n  r.get('/api/lanes', () => ({ lanes: readLanes(s.config.project.root) }));\n", 1)
wr(p, t)

p = 'web/src/views/operation/HomeBoard.tsx'
t = rd(p)
t = t.replace("  const cost = useApi<CostData>('/api/cost', { refreshOn: ['otto'], debounceMs: 2000, intervalMs: 60_000 });",
              "  const cost = useApi<CostData>('/api/cost', { refreshOn: ['otto'], debounceMs: 2000, intervalMs: 60_000 });\n  const registry = useApi<{ lanes: Array<{ id: string; label: string; agent: string | null; focus: string }> }>('/api/lanes');")
old = "  const cats = s?.categories ?? [];"
new = """  // the live reader needs a first poll (~30 s after the service starts); until it has answered, the registered lanes
  // are drawn from the registry as "queued", so the board is complete the moment you land
  const live = s?.categories ?? [];
  const cats = live.length ? live : (registry.data?.lanes ?? []).map((l) => ({
    id: l.id, label: l.label, agent: l.agent, sentence: l.focus, state: 'idle' as NodeState, stateLabel: 'queued', nodeId: '', lastActivityAt: null as string | null,
  }));"""
assert old in t
t = t.replace(old, new, 1)
# the pill: warming with lanes known reads as queued, not as an unknown
t = t.replace("    if (s.warming) pill = { text: 'WARMING UP', cls: 'warn' };",
              "    if (s.warming) pill = { text: cats.length ? `QUEUED ${pad3(0)}/${pad3(cats.length)} · READING` : 'WARMING UP', cls: 'warn' };")
wr(p, t)
print("lanes wired")
