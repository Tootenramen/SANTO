// Section-level markdown parsing for the authority documents. Fenced code is respected (00_REFERENCES has
// `#` comment lines inside a bash fence that are NOT headings).

export const STATUS_TAGS: Array<{ tag: string; re: RegExp; tone: 'canon' | 'draft' | 'absurd' | 'ships' | 'open' | 'reversed' | 'observed' | 'memory' | 'nofootage' | 'delegated' }> = [
  { tag: 'CANON', re: /✅\s*CANON/, tone: 'canon' },
  { tag: 'DRAFT', re: /📝\s*DRAFT/, tone: 'draft' },
  { tag: 'ABSURD', re: /🔥\s*ABSURD/, tone: 'absurd' },
  { tag: 'GAME ONE SHIPS', re: /🎯\s*GAME ONE SHIPS|🎯$/, tone: 'ships' },
  { tag: 'OPEN', re: /⬜\s*OPEN/, tone: 'open' },
  { tag: 'REVERSED', re: /⛔\s*REVERSED/, tone: 'reversed' },
  { tag: 'OBSERVED', re: /👁️?\s*OBSERVED/, tone: 'observed' },
  { tag: 'FROM MEMORY', re: /🧠\s*FROM MEMORY/, tone: 'memory' },
  { tag: 'NO FOOTAGE', re: /❓\s*NO FOOTAGE/, tone: 'nofootage' },
  { tag: 'delegated', re: /\(delegated\)/, tone: 'delegated' },
];

export interface MdSection { ord: number; level: number; heading: string; anchor: string; tags: string[]; lineStart: number; lineEnd: number; body: string }

export function anchorOf(h: string): string {
  return h.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

export function tagsIn(text: string): string[] {
  return STATUS_TAGS.filter((t) => t.re.test(text)).map((t) => t.tag);
}

export function sections(text: string, maxLevel = 3): MdSection[] {
  const lines = text.split(/\r?\n/);
  const out: MdSection[] = [];
  let fence = false;
  const starts: Array<{ level: number; heading: string; line: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) { fence = !fence; continue; }
    if (fence) continue;
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
    if (m && m[1].length <= maxLevel) starts.push({ level: m[1].length, heading: m[2], line: i + 1 });
  }
  starts.forEach((s, idx) => {
    // a section ends where the next heading of the same or higher level begins
    let end = lines.length;
    for (let k = idx + 1; k < starts.length; k++) if (starts[k].level <= s.level) { end = starts[k].line - 1; break; }
    const body = lines.slice(s.line, end).join('\n');
    out.push({ ord: idx, level: s.level, heading: s.heading, anchor: anchorOf(s.heading), tags: tagsIn(s.heading), lineStart: s.line, lineEnd: end, body });
  });
  return out;
}

/** Parse the first markdown table in a block into rows of cells (header row first). */
export function tableRows(block: string): string[][] {
  const rows: string[][] = [];
  for (const l of block.split(/\r?\n/)) {
    if (!/^\s*\|/.test(l)) { if (rows.length) break; continue; }
    if (/^\s*\|\s*:?-{2,}/.test(l)) continue;
    rows.push(l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  }
  return rows;
}

export function frontmatter(text: string): { data: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text };
  const data: Record<string, string> = {};
  let parent = '';
  for (const l of m[1].split(/\r?\n/)) {
    const kv = /^(\s*)([A-Za-z_][\w-]*):\s*(.*)$/.exec(l);
    if (!kv) continue;
    if (kv[1].length === 0) { parent = kv[2]; if (kv[3]) data[kv[2]] = kv[3].replace(/^["']|["']$/g, ''); }
    else data[`${parent}.${kv[2]}`] = kv[3].replace(/^["']|["']$/g, '');
  }
  return { data, body: m[2] };
}
