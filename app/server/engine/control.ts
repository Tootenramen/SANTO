// Control-flow building blocks with hard limits: retry policy (exponential backoff + full jitter), cron-lite schedules.
// Pure functions, injected randomness and clock, so every limit is testable.

export const RETRY_LIMITS = { maxAttempts: 5, maxBackoffMs: 60_000, maxTotalMs: 5 * 60_000 } as const;
export type RetryPolicy = { max_attempts: number; backoff_ms: number; max_backoff_ms: number; on: ("network" | "5xx" | "429")[] };

/** Problems with a step's `retry` block. */
export function checkRetry(r: unknown): string[] {
  if (r === undefined) return [];
  if (!r || typeof r !== "object" || Array.isArray(r)) return ["retry must be an object"];
  const x = r as Record<string, unknown>;
  const errs: string[] = [];
  for (const k of Object.keys(x)) if (!["max_attempts", "backoff_ms", "max_backoff_ms", "on"].includes(k)) errs.push(`retry.${k}: unknown`);
  if (x.max_attempts !== undefined && (!Number.isInteger(x.max_attempts) || (x.max_attempts as number) < 1 || (x.max_attempts as number) > RETRY_LIMITS.maxAttempts)) errs.push(`retry.max_attempts must be 1..${RETRY_LIMITS.maxAttempts}`);
  if (x.backoff_ms !== undefined && (typeof x.backoff_ms !== "number" || x.backoff_ms < 0 || x.backoff_ms > RETRY_LIMITS.maxBackoffMs)) errs.push(`retry.backoff_ms must be 0..${RETRY_LIMITS.maxBackoffMs}`);
  if (x.max_backoff_ms !== undefined && (typeof x.max_backoff_ms !== "number" || x.max_backoff_ms < 0 || x.max_backoff_ms > RETRY_LIMITS.maxBackoffMs)) errs.push(`retry.max_backoff_ms must be 0..${RETRY_LIMITS.maxBackoffMs}`);
  if (x.on !== undefined && (!Array.isArray(x.on) || x.on.some((o) => !["network", "5xx", "429"].includes(o)))) errs.push('retry.on must list "network", "5xx" and/or "429"');
  return errs;
}

export function retryPolicy(r: unknown): RetryPolicy {
  const x = (r ?? {}) as Partial<RetryPolicy>;
  return {
    max_attempts: Math.min(x.max_attempts ?? 3, RETRY_LIMITS.maxAttempts),
    backoff_ms: Math.min(x.backoff_ms ?? 500, RETRY_LIMITS.maxBackoffMs),
    max_backoff_ms: Math.min(x.max_backoff_ms ?? 10_000, RETRY_LIMITS.maxBackoffMs),
    on: x.on ?? ["network", "5xx", "429"],
  };
}

/** Delay before attempt `n` (n = 1 is the first RETRY): full jitter over an exponential ceiling. */
export function backoffDelay(p: RetryPolicy, n: number, rand: () => number = Math.random): number {
  const ceiling = Math.min(p.max_backoff_ms, p.backoff_ms * 2 ** (n - 1));
  return Math.floor(rand() * ceiling);
}

/** Which retry class an error/status belongs to, or undefined when it must not be retried. */
export function retryClass(e: unknown): "network" | "5xx" | "429" | undefined {
  const status = (e as { status?: number })?.status;
  if (status === 429) return "429";
  if (typeof status === "number" && status >= 500) return "5xx";
  if (typeof status === "number") return undefined; // 4xx: the request is wrong; retrying will not fix it
  const m = String((e as Error)?.message ?? "");
  if (/egress|blocked|not_allowlisted|private_address|scheme|credentials|tainted|input_invalid|unknown_action|requires_approval|expression/i.test(m)) return undefined; // policy refusals are final
  if (/timeout|ECONNRESET|ECONNREFUSED|EPIPE|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(m)) return "network";
  return undefined;
}

// ---- cron-lite --------------------------------------------------------------------------------------------------
// Five fields: minute hour day-of-month month day-of-week. Each field: `*`, `*/n`, `a`, `a-b`, `a-b/n`, comma lists.
// Evaluated in UTC (stated, not guessed). Day-of-month and day-of-week combine with OR when both are restricted (as in cron).
const FIELDS: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]; // day-of-week 7 = Sunday, folded to 0
export type Cron = { sets: Set<number>[]; domStar: boolean; dowStar: boolean };

export function parseCron(src: string): Cron {
  if (typeof src !== "string" || src.length > 100) throw new Error("schedule must be a cron string");
  const parts = src.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("schedule needs 5 fields: minute hour day-of-month month day-of-week (UTC)");
  const sets = parts.map((p, i) => {
    const [lo, hi] = FIELDS[i]!;
    const s = new Set<number>();
    for (const item of p.split(",")) {
      const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
      if (!m) throw new Error(`schedule field ${i + 1}: bad item "${item}"`);
      const a = m[1] === "*" ? lo : Number(m[2]);
      const b = m[1] === "*" ? hi : m[3] !== undefined ? Number(m[3]) : m[4] ? hi : a;
      const step = m[4] ? Number(m[4]) : 1;
      if (a < lo || b > hi || a > b || step < 1) throw new Error(`schedule field ${i + 1}: "${item}" out of range ${lo}-${hi}`);
      for (let v = a; v <= b; v += step) s.add(i === 4 && v === 7 ? 0 : v);
    }
    return s;
  });
  return { sets, domStar: parts[2] === "*", dowStar: parts[4] === "*" };
}

function matches(c: Cron, d: Date): boolean {
  const [mi, h, dom, mo, dow] = c.sets as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  if (!mi.has(d.getUTCMinutes()) || !h.has(d.getUTCHours()) || !mo.has(d.getUTCMonth() + 1)) return false;
  const a = dom.has(d.getUTCDate()), b = dow.has(d.getUTCDay());
  return c.domStar || c.dowStar ? a && b : a || b;
}

/** First matching minute strictly after `after` (ms). Searches at most ~4 years; undefined when it never fires. */
export function nextCron(c: Cron, after: number): number | undefined {
  let t = Math.floor(after / 60_000) * 60_000 + 60_000;
  const end = t + 4 * 366 * 24 * 60 * 60_000;
  while (t < end) {
    const d = new Date(t);
    if (!c.sets[3]!.has(d.getUTCMonth() + 1)) { t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); continue; }
    if (matches(c, d)) return t;
    const a = c.sets[2]!.has(d.getUTCDate()), b = c.sets[4]!.has(d.getUTCDay());
    if (!(c.domStar || c.dowStar ? a && b : a || b)) { t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); continue; }
    if (!c.sets[1]!.has(d.getUTCHours())) { t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours() + 1); continue; }
    t += 60_000;
  }
  return undefined;
}
