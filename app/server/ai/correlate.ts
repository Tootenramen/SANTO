// PAR-4 correlation: "have we seen this indicator before?" as a built-in READ tool for the investigation agent.
// It answers from the local raw-event store only (no egress), returns counts and event ids, never other events' bodies,
// and accepts only real indicators (IPv4, email, hash, URL, hostname): the agent's selection rule already forces the
// value to occur in the event, and this keeps the tool from being an arbitrary substring oracle over every hook's data.
// Wiring (core, engine.ts `agent` case): declare `{ "builtin": "santo.related_events" }` in the step's tools; in exec,
// `isBuiltinTool(tool) ? relatedEvents(db, String(args.indicator), { now, excludeEventId: ctx.event.id }) : invokeAction(...)`.
import type { DatabaseSync } from "node:sqlite";
import type { ToolSpec } from "./agent.ts";
import { FORMATS } from "./agent.ts";

export const RELATED_EVENTS = "santo.related_events";
export const RELATED_EVENTS_TOOL: ToolSpec = {
  name: RELATED_EVENTS, kind: "read", indicator: "any",
  description: "Prior sightings of an indicator (IP, email, hash, URL, hostname) in events received in the last 30 days: count, hooks, first/last seen, event ids. Local, no egress.",
  args: { indicator: { type: "string", max_length: 256 } }, required: ["indicator"],
};
export const BUILTIN_TOOLS: Record<string, ToolSpec> = { [RELATED_EVENTS]: RELATED_EVENTS_TOOL };
export const isBuiltinTool = (name: string) => Object.hasOwn(BUILTIN_TOOLS, name);

const KINDS = ["ipv4", "email", "sha256", "sha1", "md5", "uri", "hostname"] as const;
/** Which indicator kind a value is, or undefined. Hostnames need a dot so single words ("admin") never qualify. */
export function indicatorKind(v: string): string | undefined {
  return KINDS.find((k) => FORMATS[k]!(v) && (k !== "hostname" || /\.[a-z]{2,}$/i.test(v)));
}

/** Matches the indicator only as a whole token: 198.51.100.7 is not in 198.51.100.70, nor a.example in data.example. */
export function boundedPattern(indicator: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9_@.-])${indicator.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, "i");
}

export type Related = {
  indicator: string; kind: string; window_days: number; prior_sightings: number; hooks: number;
  first_seen?: string; last_seen?: string; events: { id: string; hook_id: string; received_at: string }[];
  scanned: number; truncated: boolean;
};

/** Bytes of event bodies one lookup reads at most. */
export const RELATED_MAX_BYTES = 40_000_000;

/**
 * Count earlier events whose raw body contains the indicator. Bounded: only the newest events inside the window are
 * examined, up to `scan` events and `maxBytes` of bodies (`scanned` and `truncated` say how far it got), and at most
 * `limit` ids are returned.
 */
export function relatedEvents(db: DatabaseSync, indicator: string, o: { now: number; excludeEventId?: string; windowDays?: number; scan?: number; maxBytes?: number; limit?: number }): Related | { error: string } {
  const kind = indicatorKind(indicator);
  if (!kind) return { error: "not an indicator (IPv4, email, hash, URL or hostname)" };
  const windowDays = Math.min(Math.max(1, o.windowDays ?? 30), 90), scan = Math.min(o.scan ?? 5000, 20_000), limit = Math.min(o.limit ?? 10, 50);
  const since = o.now - windowDays * 86_400_000;
  const inWindow = Number((db.prepare("SELECT COUNT(*) AS n FROM events WHERE received_at >= ?").get(since) as { n: number }).n);
  // The plain substring check is a cheap prefilter; the token-boundary check then drops partial matches, so
  // 198.51.100.7 is not "seen" in 198.51.100.70 nor a.example in data.example.
  const bounded = boundedPattern(indicator), needle = indicator.toLowerCase();
  const maxBytes = Math.max(0, o.maxBytes ?? RELATED_MAX_BYTES);
  type Row = { id: string; hook_id: string; received_at: number };
  const rows: Row[] = [];
  let scanned = 0, bytes = 0;
  // One row at a time with a byte budget: this runs on the listener's thread, and whoever sends the events chooses
  // how big they are and how many there are.
  const newest = db.prepare("SELECT id, hook_id, received_at, LENGTH(body) AS n, CAST(body AS TEXT) AS b FROM events WHERE received_at >= ? ORDER BY seq DESC LIMIT ?").iterate(since, scan);
  for (const r of newest as Iterable<Row & { n: number | null; b: string | null }>) {
    bytes += r.n ?? 0;
    if (bytes > maxBytes) break;
    scanned++;
    const body = r.b ?? "";
    if (r.id !== o.excludeEventId && body.toLowerCase().includes(needle) && bounded.test(body)) rows.push({ id: r.id, hook_id: r.hook_id, received_at: r.received_at });
  }
  rows.sort((a, b) => b.received_at - a.received_at);
  // ISO dates, not epoch ms: a 13-digit number is pseudonymized as a card number on its way to the model.
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    indicator, kind, window_days: windowDays, prior_sightings: rows.length, hooks: new Set(rows.map((r) => r.hook_id)).size,
    first_seen: rows.length ? iso(rows.at(-1)!.received_at) : undefined, last_seen: rows.length ? iso(rows[0]!.received_at) : undefined,
    events: rows.slice(0, limit).map((r) => ({ id: r.id, hook_id: r.hook_id, received_at: iso(r.received_at) })),
    scanned, truncated: scanned < inWindow,
  };
}
