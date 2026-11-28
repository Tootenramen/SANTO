// Retro-hunt (ai lane IDEAS, 2026-10-27; the "Threat Hunter" that 7AI and Prophet market): when an alert is judged
// malicious, take its indicators and sweep the local event store for where else they appeared, so the analyst sees the
// scope (other events, other sources, how long before this alert it started) instead of one alert. Deterministic, local,
// read-only: it matches with the correlation tool's token-boundary pattern and returns ids and counts, never other
// events' bodies. Indicators that appear in most events (the company's own domain, a scanner) are reported as common and
// kept out of the scope so they cannot inflate it. It runs on the loop ingress shares, so it reads the window ONCE for all
// indicators, stops at a byte budget, and says so when the search was partial.
import type { DatabaseSync } from "node:sqlite";
import { indicatorKind, boundedPattern } from "./correlate.ts";
import type { Related } from "./correlate.ts";

const CANDIDATES = [
  /\bhttps?:\/\/[^\s"'<>\\]{4,512}/gi,
  /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}\b/g,
  /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g,
  /\b(?:[a-f0-9]{64}|[a-f0-9]{40}|[a-f0-9]{32})\b/gi,
  /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,32}[a-z]{2,24}\b/gi,
];
const MAX_INDICATORS = 20;
/** Defaults for one sweep: the newest events in the window, and how much body text it reads before it stops. */
export const HUNT_SCAN = 5000, HUNT_MAX_BYTES = 40_000_000;
const HITS_LISTED = 50;
const FILE_EXT = /\.(?:exe|dll|sys|pdf|docx?|xlsx?|pptx?|zip|rar|7z|iso|ps1|bat|cmd|vbs|js|jar|txt|log|json|csv|xml|ya?ml|png|jpe?g|gif|sh|py|tmp|dat|bin|lnk|msi)$/i;

/** Indicators in an event, in order of appearance, deduplicated, at most 20. Hostnames inside a URL or email are not repeated. */
export function extractIndicators(text: string): { value: string; kind: string }[] {
  const seen = new Map<string, { value: string; kind: string; at: number }>();
  const covered = new Uint8Array(text.length); // characters already taken; a list of spans made this quadratic
  const kinds = new Map<string, string | undefined>(); // classifying is the costly step: once per distinct value
  for (const re of CANDIDATES) {
    const domains = re === CANDIDATES.at(-1);
    let added = 0;
    for (const m of text.matchAll(re)) {
      const at = m.index!, v = m[0].replace(/[.,;:)\]}]+$/, "");
      if (covered[at]) continue; // part of a URL/email already taken
      if (domains && FILE_EXT.test(v)) continue; // a domain match can only be a hostname: no need to classify a file name
      if (!kinds.has(v)) kinds.set(v, indicatorKind(v));
      const kind = kinds.get(v);
      if (!kind || (kind === "hostname" && FILE_EXT.test(v))) continue; // invoice.pdf, evil.exe are file names, not hosts
      covered.fill(1, at, at + v.length);
      const key = v.toLowerCase();
      if (seen.has(key)) continue;
      seen.set(key, { value: v, kind, at });
      // Anything this pattern would find later sits after MAX_INDICATORS earlier ones, so it cannot make the list.
      if (++added >= MAX_INDICATORS) break;
    }
  }
  return [...seen.values()].sort((a, b) => a.at - b.at).slice(0, MAX_INDICATORS).map(({ value, kind }) => ({ value, kind }));
}

export type HuntHit = Pick<Related, "indicator" | "kind" | "prior_sightings" | "hooks" | "first_seen" | "last_seen"> & { events: string[]; common: boolean };
export type HuntReport = {
  event_id: string; window_days: number; indicators: number;
  hits: HuntHit[];            // indicators seen elsewhere, most sightings first
  scope: { events: number; hooks: string[]; earliest?: string; dwell_days?: number };
  common: string[];          // seen in most events: likely infrastructure, kept out of the scope
  scanned: number;            // events actually searched
  truncated: boolean;         // the window held more than was searched
  summary: string;
};

/** Sweep the store for every indicator of one event. `now` is the hunt time; `received_at` of the alert anchors dwell time. */
export function retroHunt(db: DatabaseSync, eventId: string, o: { now: number; windowDays?: number; commonShare?: number; scan?: number; maxBytes?: number }): HuntReport | { error: string } {
  const ev = db.prepare("SELECT id, hook_id, received_at, CAST(body AS TEXT) AS b FROM events WHERE id = ?").get(eventId) as { id: string; hook_id: string; received_at: number; b: string | null } | undefined;
  if (!ev) return { error: "no such event" };
  const windowDays = Math.min(Math.max(1, o.windowDays ?? 30), 90), share = Math.min(Math.max(0.2, o.commonShare ?? 0.5), 1);
  const inds = extractIndicators(ev.b ?? "");
  const since = o.now - windowDays * 86_400_000, scan = Math.min(Math.max(1, o.scan ?? HUNT_SCAN), 20_000);
  const maxBytes = Math.max(0, o.maxBytes ?? HUNT_MAX_BYTES);
  type Seen = { id: string; hook_id: string; received_at: number };
  const wanted = inds.map((ind) => ({ ...ind, needle: ind.value.toLowerCase(), pattern: boundedPattern(ind.value), rows: [] as Seen[] }));
  let scanned = 0, inWindow = 0;
  if (wanted.length) {
    inWindow = Number((db.prepare("SELECT COUNT(*) AS n FROM events WHERE received_at >= ?").get(since) as { n: number }).n);
    const rows = db.prepare("SELECT id, hook_id, received_at, LENGTH(body) AS n, CAST(body AS TEXT) AS b FROM events WHERE received_at >= ? ORDER BY seq DESC LIMIT ?").iterate(since, scan);
    let bytes = 0;
    for (const row of rows as Iterable<Seen & { n: number | null; b: string | null }>) {
      bytes += row.n ?? 0;
      if (bytes > maxBytes) break;
      scanned++;
      if (row.id === ev.id) continue;
      const body = row.b ?? "", low = body.toLowerCase();
      for (const w of wanted) if (low.includes(w.needle) && w.pattern.test(body)) w.rows.push({ id: row.id, hook_id: row.hook_id, received_at: row.received_at });
    }
  }
  const truncated = scanned < inWindow;
  const iso = (ms: number) => new Date(ms).toISOString();
  const hits: HuntHit[] = [];
  for (const w of wanted) {
    const n = w.rows.length;
    if (!n) continue;
    w.rows.sort((a, b) => b.received_at - a.received_at);
    const common = scanned >= 20 && n / scanned >= share;
    hits.push({ indicator: w.value, kind: w.kind, prior_sightings: n, hooks: new Set(w.rows.map((r) => r.hook_id)).size, first_seen: iso(w.rows[n - 1]!.received_at), last_seen: iso(w.rows[0]!.received_at), events: w.rows.slice(0, HITS_LISTED).map((r) => r.id), common });
  }
  hits.sort((a, b) => b.prior_sightings - a.prior_sightings || a.indicator.localeCompare(b.indicator));
  const scoped = hits.filter((h) => !h.common);
  const ids = new Set(scoped.flatMap((h) => h.events));
  const hookRows = ids.size ? db.prepare(`SELECT DISTINCT hook_id FROM events WHERE id IN (${[...ids].map(() => "?").join(",")}) ORDER BY hook_id`).all(...ids) as { hook_id: string }[] : [];
  const earliest = scoped.map((h) => h.first_seen!).sort()[0];
  const dwell = earliest ? Math.max(0, Math.round((ev.received_at - Date.parse(earliest)) / 86_400_000 * 10) / 10) : undefined;
  const scope = { events: ids.size, hooks: hookRows.map((r) => r.hook_id), earliest, dwell_days: dwell };
  const summary = !inds.length ? "no indicators in this event to hunt for"
    : !scoped.length ? `none of ${inds.length} indicator(s) appeared in other events in the last ${windowDays} days${hits.length ? ` (${hits.length} common one(s) ignored)` : ""}`
    : `${scoped.length} of ${inds.length} indicator(s) appeared in ${ids.size} other event(s) across ${scope.hooks.length} source(s); earliest ${earliest}${dwell ? `, ${dwell} day(s) before this alert` : ""}. Review those events before closing: the incident may be wider than this alert.`;
  const partial = truncated ? ` Partial search: only the newest ${scanned} of ${inWindow} events in the window were read.` : "";
  return { event_id: ev.id, window_days: windowDays, indicators: inds.length, hits, scope, common: hits.filter((h) => h.common).map((h) => h.indicator), scanned, truncated, summary: summary + partial };
}
