// Parsers for the project's own evidence formats on Z:. Each returns exactly what the file says.

export interface CheckLine { ok: boolean; text: string }

export interface NightlyResults {
  stamp: string | null; verdict: 'GREEN' | 'RED' | null; passed: number | null; failed: number | null;
  checks: CheckLine[]; selftests: Array<{ test: string; verdict: string; checks: number | null; line: string }>;
  suites: { verdict: string; passed: number; total: number } | null; commit: string | null; treeClean: boolean | null;
}

const stripBold = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').trim();

export function parseNightlyResults(text: string): NightlyResults {
  const stamp = /^#\s+Nightly verification\s+[—-]\s+(\S+)/m.exec(text)?.[1] ?? null;
  const v = /^##\s*VERDICT:\s*(GREEN|RED)\s*[—-]\s*(.*)$/m.exec(text);
  let passed: number | null = null;
  let failed: number | null = null;
  if (v) {
    const a = /(\d+)\s+checks passed,\s*(\d+)\s+failed/.exec(v[2]);
    const b = /(\d+)\s+failed,\s*(\d+)\s+passed/.exec(v[2]);
    if (a) { passed = +a[1]; failed = +a[2]; } else if (b) { failed = +b[1]; passed = +b[2]; }
  }
  const checks: CheckLine[] = [];
  let mode: 'pass' | 'fail' | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const hdr = /^###\s+(.*)$/.exec(raw);
    if (hdr) { mode = /^passed/i.test(hdr[1]) ? 'pass' : /^fail/i.test(hdr[1]) ? 'fail' : null; continue; }
    if (/^##\s/.test(raw)) { mode = null; continue; }
    const li = /^-\s+(.*)$/.exec(raw);
    if (!li || !mode) continue;
    checks.push({ ok: mode === 'pass', text: stripBold(li[1]) });
  }
  const selftests: NightlyResults['selftests'] = [];
  for (const c of checks) {
    // the suite verdict line convention: "<suite> SELFTEST PASS | <n> checks | ..." and "<suite> SELFTEST did not pass"
    const s = /^([\w.-]+)\s+SELFTEST\s+(PASS|FAIL)\s*\|\s*(\d+)\s+checks/.exec(c.text);
    if (s) selftests.push({ test: s[1], verdict: s[2], checks: +s[3], line: c.text });
    else { const f = /^([\w.-]+)\s+SELFTEST did not pass/.exec(c.text); if (f) selftests.push({ test: f[1], verdict: 'FAIL', checks: null, line: c.text }); }
  }
  const g = /\bSUITES\s+(GREEN|RED)\s*-\s*(\d+)\s*\/\s*(\d+)\s+suites/.exec(text);
  const clean = /working tree clean at\s+([0-9a-f]{7,40})/.exec(text);
  const dirty = /working tree (?:DIRTY|dirty)[^0-9a-f]*([0-9a-f]{7,40})?/.exec(text);
  return {
    stamp, verdict: (v?.[1] as 'GREEN' | 'RED') ?? null, passed, failed, checks, selftests,
    suites: g ? { verdict: g[1], passed: +g[2], total: +g[3] } : null,
    commit: clean?.[1] ?? dirty?.[1] ?? null, treeClean: clean ? true : dirty ? false : null,
  };
}

export type AskFirstTag = 'feel' | 'deletion' | 'money' | 'publishing' | 'art-direction' | 'human-judgement';

/** Keyword classification against the 00_RULES ASK FIRST list. Always labelled INFERRED in the UI. */
export function askFirstTags(text: string): AskFirstTag[] {
  const t = text.toLowerCase();
  const tags = new Set<AskFirstTag>();
  if (/\b(feel|feels|speed|numbers?|magnitude|controls?|pacing|difficulty|combat design|top speed|gameplay)\b/.test(t)) tags.add('feel');
  if (/\b(delet\w*|remove|discard)\b/.test(t)) tags.add('deletion');
  if (/(\$\d|\bpaid\b|\bmoney\b|\bspend\w*|\/mo\b|\bsubscription\b|\bcost\b)/.test(t)) tags.add('money');
  if (/\b(publish\w*|push\w*|upload\w*|remote|github|post\w*)\b/.test(t)) tags.add('publishing');
  if (/\b(art direction|lighting|palette|look|lookdev|variant|visual|colour|color)\b/.test(t)) tags.add('art-direction');
  if (/\b(human|eyes|taste|judgement|judgment|your words|capture|footage|play(?:ed|test))\b/.test(t)) tags.add('human-judgement');
  return [...tags];
}

export interface ReportDecision { number: number; question: string; recommendation: string | null; options: string[]; raw: string; line: number }
export interface MorningReport { title: string | null; greenLine: string | null; decisions: ReportDecision[]; sections: string[] }

export function parseMorningReport(text: string): MorningReport {
  const lines = text.split(/\r?\n/);
  const title = /^#\s+(.*)$/m.exec(text)?.[1] ?? null;
  const sections = lines.filter((l) => /^##\s/.test(l)).map((l) => l.replace(/^##\s+/, ''));
  const green = /\*\*([^*]*(?:GREEN|RED)[^*]*)\*\*/.exec(text)?.[1] ?? null;
  const decisions: ReportDecision[] = [];
  let inDec = false;
  let cur: { n: number; buf: string[]; line: number } | null = null;
  const flush = () => {
    if (!cur) return;
    const raw = cur.buf.join(' ').replace(/\s+/g, ' ').trim();
    let question = raw;
    let options: string[] = [];
    let recommendation: string | null = null;
    // Format A/B (2026-09-11/12 night): "**Question.** detail **Recommend: X** *(a / b)*"
    const optParen = /\*\(([^)]*\/[^)]*)\)\*\s*$/.exec(raw);
    const recExplicit = /\*\*Recommend(?:ation)?:\s*([^*]+?)\*\*/i.exec(raw);
    const leadBold = /^\*\*(.+?)\*\*/.exec(raw);
    if (optParen) options = optParen[1].split(/\s*\/\s*/).map((o) => stripBold(o)).filter(Boolean);
    if (recExplicit) recommendation = recExplicit[1].replace(/[.\s]+$/, '').trim();
    if (optParen || recExplicit) {
      question = leadBold ? leadBold[1] : raw.replace(optParen?.[0] ?? '', '');
    } else {
      // Format C (2026-09-12 evening): "Question? — **recommended** / other"
      const cut = raw.lastIndexOf(' — ');
      if (cut > 0) {
        question = raw.slice(0, cut).trim();
        const tail = raw.slice(cut + 3).trim();
        const opts = tail.split(/\s+\/\s+/).map((o) => o.trim()).filter(Boolean);
        const rec = opts.find((o) => /^\*\*.+\*\*/.test(o));
        recommendation = rec ? stripBold(rec).replace(/,.*$/, '').trim() : null;
        options = opts.map(stripBold);
      } else if (leadBold) question = leadBold[1];
    }
    decisions.push({ number: cur.n, question: stripBold(question).replace(/`/g, '').replace(/\s+/g, ' ').trim(), recommendation, options, raw, line: cur.line });
    cur = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^##\s/.test(l)) { flush(); inDec = /decision/i.test(l); continue; }
    if (!inDec) continue;
    const m = /^(\d+)\.\s+(.*)$/.exec(l);
    if (m) { flush(); cur = { n: +m[1], buf: [m[2]], line: i + 1 }; continue; }
    if (cur && /^\s+\S/.test(l)) cur.buf.push(l.trim());
    else if (cur && l.trim() === '') flush();
  }
  flush();
  return { title, greenLine: green, decisions, sections };
}

export interface HarnessResult { title: string | null; stamp: string | null; verdict: string | null; passed: number | null; failed: number | null; checks: CheckLine[] }

export function parseHarnessResult(text: string): HarnessResult {
  const t = /^#\s+(.*?)\s+[—-]\s+(\d{4}-\d{2}-\d{2}_\d{4})\s*$/m.exec(text);
  const title = t?.[1] ?? /^#\s+(.*)$/m.exec(text)?.[1] ?? null;
  const v = /\*\*VERDICT:\s*(GREEN|RED)\*\*\s*(.*)$/m.exec(text);
  const checks: CheckLine[] = [];
  for (const m of text.matchAll(/^-\s+\[(ok|FAIL)\]\s+(.*)$/gm)) checks.push({ ok: m[1] === 'ok', text: m[2].trim() });
  let passed: number | null = null;
  let failed: number | null = null;
  if (v) {
    const a = /(\d+)\s+failed,\s*(\d+)\s+passed/.exec(v[2]);
    const b = /\((\d+)\s+checks\)/.exec(v[2]);
    if (a) { failed = +a[1]; passed = +a[2]; }
    else if (b) { passed = checks.filter((c) => c.ok).length || +b[1]; failed = checks.filter((c) => !c.ok).length; }
  }
  if (passed === null && checks.length) { passed = checks.filter((c) => c.ok).length; failed = checks.length - passed; }
  return { title, stamp: t?.[2] ?? null, verdict: v?.[1] ?? null, passed, failed, checks };
}

/** Folder stamps like 2026-09-13_0212 are LOCAL wall-clock time (bash `date` on this machine). */
export function stampToDate(stamp: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})/.exec(stamp);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

