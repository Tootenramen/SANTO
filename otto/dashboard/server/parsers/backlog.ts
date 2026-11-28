// BACKLOG.md parser. BACKLOG.md IS the board: this turns it into sections and items without inventing anything.
// Item keys are derived from section + title so app-only card fields survive unrelated edits to the file.

export type SectionKind = 'milestone' | 'band' | 'done' | 'other';

export interface BacklogSection {
  key: string; ord: number; kind: SectionKind; code: string | null; title: string; heading: string;
  statusNote: string | null; proofLine: string | null; line: number;
}

export interface BacklogItem {
  key: string; sectionKey: string; ord: number; checked: boolean; title: string; text: string;
  cd: boolean; cdOpen: boolean; cdAnsweredOn: string | null; cdAnswers: string[];
  proof: string | null; evidence: string[]; dates: string[]; hashes: string[];
  lineStart: number; lineEnd: number; // 1-based inclusive
}

export interface BacklogDoc { sections: BacklogSection[]; items: BacklogItem[]; eol: '\r\n' | '\n' }

export function slug(s: string): string {
  return s.toLowerCase().replace(/[`*_~]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
}

function stripMd(s: string): string {
  return s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
}

export function parseBacklog(text: string): BacklogDoc {
  const eol: '\r\n' | '\n' = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const sections: BacklogSection[] = [];
  const items: BacklogItem[] = [];
  let cur: BacklogSection | null = null;
  let inFence = false;
  const usedKeys = new Set<string>();

  const finishItem = (it: BacklogItem | null, endIdx: number) => {
    if (!it) return;
    // trim trailing blank lines from the item's range
    let e = endIdx;
    while (e > it.lineStart - 1 && lines[e]?.trim() === '') e--;
    it.lineEnd = e + 1;
    const body = lines.slice(it.lineStart - 1, it.lineEnd).join('\n');
    it.text = body.replace(/^- \[[ xX]\] /, '');
    const cdCount = (body.match(/\[DIRECTOR\]/g) || []).length;
    // an answer runs to its closing backtick or the next blank line, across wrapped lines
    const answered = [...body.matchAll(/\[DIRECTOR\]\s*ANSWERED\s*(\d{4}-\d{2}-\d{2})?[^:\n]*:?\s*([^`]*?)(?:`|\*|\n\s*\n|$)/g)];
    it.cd = cdCount > 0;
    it.cdAnswers = answered.map((m) => stripMd((m[2] || '').replace(/\s+/g, ' ')).slice(0, 400));
    it.cdAnsweredOn = answered.length ? (answered[answered.length - 1][1] ?? null) : null;
    // every "[DIRECTOR] ANSWERED" line contains a [DIRECTOR] token itself: open markers are the others, and each answer closes one
    it.cdOpen = cdCount - answered.length > answered.length;
    it.dates = [...new Set(body.match(/\b20\d\d-\d\d-\d\d\b/g) || [])];
    it.hashes = [...new Set([...body.matchAll(/`([0-9a-f]{7,40})`|\(([0-9a-f]{8})\)/g)].map((m) => m[1] || m[2]))];
    it.evidence = [...new Set([...body.matchAll(/`([A-Za-z]:\\[^`]+|[\w.\-]+_20\d\d-\d\d-\d\d[^`]*|[\w./\\-]+\.(?:md|log|png|txt))`/g)].map((m) => m[1]))];
    const proof = body.match(/Proof:\s*([^\n]+)/) || body.match(/\*\*((?:v\d+ )?PROVEN[^*]*)\*\*([^\n]*)/i) || body.match(/\*\*(Proven[^*]*)\*\*([^\n]*)/i) || body.match(/(SELFTEST PASS[^\n]*|GREEN \d+\/\d+[^\n]*|Result: Succeeded[^\n]*)/);
    it.proof = proof ? stripMd(proof.slice(1).join('')).slice(0, 400) : null;
    items.push(it);
  };

  let open: BacklogItem | null = null;
  let ordInSection = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h && !line.startsWith('###')) {
      finishItem(open, i - 1); open = null;
      const heading = h[1];
      let kind: SectionKind = 'other';
      let code: string | null = null;
      let title = heading;
      let statusNote: string | null = null;
      const m = /^(M\d+[a-z]?|P\d)\s+[—–-]+\s+(.*)$/.exec(heading);
      if (m) {
        code = m[1];
        kind = code.startsWith('M') ? 'milestone' : 'band';
        const rest = m[2];
        const s = /^(.*?)\s+[—–]\s+\*\*(.+?)\*\*\s*$/.exec(rest);
        title = stripMd(s ? s[1] : rest);
        statusNote = s ? s[2] : null;
        if (kind === 'band') {
          const s2 = /^(.*?)\.\s+(.*)$/.exec(stripMd(rest));
          if (s2 && /closed/i.test(s2[1])) { title = s2[1]; statusNote = s2[2]; }
        }
      } else if (/^Done\b/i.test(heading)) { kind = 'done'; code = 'DONE'; title = 'Done'; }
      let proofLine: string | null = null;
      for (let k = i + 1; k < Math.min(lines.length, i + 4); k++) {
        const t = lines[k].trim();
        if (!t) continue;
        if (/^\*.*\*$/.test(t) && !t.startsWith('**')) proofLine = stripMd(t);
        break;
      }
      cur = { key: code ? code : slug(heading), ord: sections.length, kind, code, title, heading, statusNote, proofLine, line: i + 1 };
      sections.push(cur);
      ordInSection = 0;
      continue;
    }
    const it = /^- \[([ xX])\] (.*)$/.exec(line);
    if (it && cur) {
      finishItem(open, i - 1);
      const first = it[2];
      const bold = /\*\*(.+?)\*\*/.exec(first);
      const title = stripMd(bold ? bold[1] : first.split(/(?<=\.)\s/)[0]).replace(/\.$/, '').slice(0, 160);
      let key = `${cur.key}:${slug(title)}`;
      let n = 2;
      while (usedKeys.has(key)) key = `${cur.key}:${slug(title)}-${n++}`;
      usedKeys.add(key);
      open = {
        key, sectionKey: cur.key, ord: ordInSection++, checked: it[1].toLowerCase() === 'x', title, text: '',
        cd: false, cdOpen: false, cdAnsweredOn: null, cdAnswers: [], proof: null, evidence: [], dates: [], hashes: [],
        lineStart: i + 1, lineEnd: i + 1,
      };
      continue;
    }
    if (open) {
      // continuation: indented or blank; anything else at column 0 ends the item
      if (line.trim() === '' || /^\s+/.test(line)) continue;
      finishItem(open, i - 1); open = null;
    }
  }
  finishItem(open, lines.length - 1);
  return { sections, items, eol };
}

export function backlogCounts(doc: BacklogDoc) {
  const bySection: Record<string, { total: number; checked: number; open: number; cdOpen: number }> = {};
  for (const s of doc.sections) bySection[s.key] = { total: 0, checked: 0, open: 0, cdOpen: 0 };
  for (const it of doc.items) {
    const b = bySection[it.sectionKey];
    b.total++; if (it.checked) b.checked++; else b.open++; if (it.cdOpen) b.cdOpen++;
  }
  return {
    milestones: doc.sections.filter((s) => s.kind === 'milestone').length,
    bands: doc.sections.filter((s) => s.kind === 'band').length,
    items: doc.items.length,
    checked: doc.items.filter((i) => i.checked).length,
    unchecked: doc.items.filter((i) => !i.checked).length,
    cdOpen: doc.items.filter((i) => i.cdOpen).length,
    cdAnswered: doc.items.filter((i) => i.cdAnswers.length > 0).length,
    bySection,
  };
}

// ---------------------------------------------------------------- write-back edits (pure; the action layer applies them)

export interface BacklogEdit { kind: 'tick' | 'untick' | 'note' | 'answer_cd'; itemKey: string; text?: string; date: string }

/** Returns the new file text. Preserves the file's own line endings and every untouched byte. */
export function applyBacklogEdit(text: string, edit: BacklogEdit): string {
  const doc = parseBacklog(text);
  const it = doc.items.find((i) => i.key === edit.itemKey);
  if (!it) throw new Error(`backlog item not found: ${edit.itemKey}`);
  const eol = doc.eol;
  const lines = text.split(/\r?\n/);
  const indent = '      ';
  const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
  if (edit.kind === 'tick' || edit.kind === 'untick') {
    const want = edit.kind === 'tick' ? '- [x] ' : '- [ ] ';
    if (!/^- \[[ xX]\] /.test(lines[it.lineStart - 1])) throw new Error('item line no longer matches');
    lines[it.lineStart - 1] = want + lines[it.lineStart - 1].slice(6);
    if (edit.kind === 'tick') {
      if (!edit.text || !clean(edit.text)) throw new Error('ticking requires a proof line (rule 1: proof or it did not happen)');
      lines.splice(it.lineEnd, 0, `${indent}Proof (ticked by the DIRECTOR in Mission Control, ${edit.date}): ${clean(edit.text)}`);
    }
  } else if (edit.kind === 'note') {
    if (!edit.text || !clean(edit.text)) throw new Error('note text required');
    lines.splice(it.lineEnd, 0, `${indent}Note (DIRECTOR, ${edit.date}): ${clean(edit.text)}`);
  } else if (edit.kind === 'answer_cd') {
    if (!it.cdOpen) throw new Error('item has no open [DIRECTOR] decision');
    if (!edit.text || !clean(edit.text)) throw new Error('answer text required');
    lines.splice(it.lineEnd, 0, `${indent}\`[DIRECTOR] ANSWERED ${edit.date}: ${clean(edit.text).replace(/`/g, "'")}\``);
  }
  return lines.join(eol);
}
