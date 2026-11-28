// QA-5: triage the browser gate's failures against the known-issue list (qa/browser/known.json).
// A failure is KNOWN when an entry names its kind, route and viewport (theme optional) and, for overflow, the page is no
// wider than the entry's max_px. Everything else is a REGRESSION and turns the verdict RED. An entry that matches nothing
// is STALE: the issue was fixed, so the entry should go (reported, not failed: fixing a known issue must not go red).
/** One failed check of qa/browser/console.e2e.ts. kind + route + theme + viewport identify it; px carries the overflow size. */
export type Failure = { kind: "signin" | "routes" | "axe" | "overflow" | "console" | "keyboard"; route: string; theme: string; viewport: string; detail: string; px?: number };

export type Known = { backlog: string; kind: Failure["kind"]; route: string; viewport: string; theme?: string; max_px?: number };
export type Triage = { regressions: { failure: Failure; why: string }[]; known: { failure: Failure; backlog: string }[]; stale: Known[] };

export function triage(failures: Failure[], known: Known[]): Triage {
  const t: Triage = { regressions: [], known: [], stale: [] };
  const used = new Set<Known>();
  for (const f of failures) {
    const same = known.filter((k) => k.kind === f.kind && k.route === f.route && k.viewport === f.viewport && (k.theme === undefined || k.theme === f.theme));
    if (!same.length) { t.regressions.push({ failure: f, why: "new" }); continue; }
    const k = same[0]!;
    used.add(k);
    if (f.kind === "overflow" && k.max_px !== undefined && (f.px ?? Infinity) > k.max_px) {
      t.regressions.push({ failure: f, why: `worse than known (${f.px}px > ${k.max_px}px, ${k.backlog})` });
      continue;
    }
    t.known.push({ failure: f, backlog: k.backlog });
  }
  t.stale = known.filter((k) => !used.has(k));
  return t;
}

export function describe(f: Failure): string {
  return `${f.kind} ${f.route} ${f.theme}/${f.viewport}: ${f.detail}`;
}
