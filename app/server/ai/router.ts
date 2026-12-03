// AI-4 provider routing. One AIProvider that tries an ordered list of providers with a per-call timeout and a
// per-provider circuit breaker, and records every call (provider, model, tokens, cost, latency, outcome) in a ledger.
// The offline provider is the natural last route: the platform degrades to deterministic triage, never to silence.
import type { AIProvider, AIRequest, Completion } from "./provider.ts";
import type { Price } from "./agent.ts";
import { completionPrice } from "./prices.ts";

/** daily_budget_usd: once this route's spend for the current UTC day reaches it, the route is skipped until midnight UTC
 *  (one call may overshoot by its own cost). An alert storm then degrades to the next route, normally offline triage. */
export type Route = { provider: AIProvider; timeout_ms?: number; price?: Price; daily_budget_usd?: number };
export type CallRecord = { provider: string; model?: string; ok: boolean; error?: string; skipped?: boolean; ms: number; input_tokens: number; output_tokens: number; cost_usd: number; estimated: boolean; at: number };
type Breaker = { failures: number; open_until: number };

export const ROUTER_DEFAULTS = { timeout_ms: 30_000, failure_threshold: 3, cooldown_ms: 60_000, ledger_max: 1000 };

export class RoutedProvider implements AIProvider {
  name = "router";
  routes: Route[];
  /** A route tried before the others for requests marked `triage`; breakers, budgets and the ledger stay shared. */
  triageFirst?: string;
  breakers = new Map<string, Breaker>();
  ledger: CallRecord[] = [];
  threshold: number; cooldown: number; now: () => number; onCall?: (r: CallRecord) => void;
  spend = new Map<string, { day: number; usd: number }>();
  /** Seeds today's spend after a restart (e.g. a sum over the run_costs table since dayStart). */
  spentSince?: (provider: string, dayStart: number) => number;

  constructor(routes: Route[], o: { failure_threshold?: number; cooldown_ms?: number; now?: () => number; onCall?: (r: CallRecord) => void; spentSince?: (provider: string, dayStart: number) => number; triageFirst?: string } = {}) {
    if (!routes.length) throw new Error("router needs at least one route");
    const names = routes.map((r) => r.provider.name);
    if (new Set(names).size !== names.length) throw new Error("route provider names must be unique");
    this.routes = routes;
    this.triageFirst = o.triageFirst;
    this.threshold = Math.max(1, o.failure_threshold ?? ROUTER_DEFAULTS.failure_threshold);
    this.cooldown = Math.max(0, o.cooldown_ms ?? ROUTER_DEFAULTS.cooldown_ms);
    this.now = o.now ?? Date.now;
    this.onCall = o.onCall;
    this.spentSince = o.spentSince;
    for (const r of routes) if (r.daily_budget_usd !== undefined && !(r.daily_budget_usd >= 0)) throw new Error(`daily_budget_usd for ${r.provider.name} must be a number >= 0`);
  }

  /** Spend recorded for a provider in the current UTC day. */
  spentToday(name: string): number {
    const day = Math.floor(this.now() / 86_400_000) * 86_400_000;
    let s = this.spend.get(name);
    if (!s || s.day !== day) {
      let seed = 0;
      try { const v = this.spentSince?.(name, day); if (typeof v === "number" && v >= 0) seed = v; }
      catch { return Number.POSITIVE_INFINITY; } // unknown spend fails closed (the route is skipped); retried on the next call
      s = { day, usd: seed };
      this.spend.set(name, s);
    }
    return s.usd;
  }

  private addSpend(name: string, usd: number) {
    if (Number.isFinite(this.spentToday(name))) this.spend.get(name)!.usd += usd;
  }

  /** closed: in use; open: skipped until cooldown ends; half-open: cooldown over, the next call is a trial. */
  state(name: string): "closed" | "open" | "half-open" {
    const b = this.breakers.get(name);
    if (!b || b.failures < this.threshold) return "closed";
    return this.now() < b.open_until ? "open" : "half-open";
  }

  private record(r: CallRecord) {
    this.ledger.push(r);
    if (this.ledger.length > ROUTER_DEFAULTS.ledger_max) this.ledger.splice(0, this.ledger.length - ROUTER_DEFAULTS.ledger_max);
    this.onCall?.(r);
  }

  async complete(req: AIRequest): Promise<Completion> {
    const errors: string[] = [];
    const first = req.triage ? this.routes.find((r) => r.provider.name === this.triageFirst) : undefined;
    for (const route of first ? [first, ...this.routes.filter((r) => r !== first)] : this.routes) {
      if (req.stopped?.()) throw new Error(["stopped: no further AI route is tried", ...errors].join("; "));
      const p = route.provider;
      const at = this.now();
      if (this.state(p.name) === "open") {
        errors.push(`${p.name}: circuit open`);
        this.record({ provider: p.name, ok: false, skipped: true, error: "circuit open", ms: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, estimated: false, at });
        continue;
      }
      if (route.daily_budget_usd !== undefined && this.spentToday(p.name) >= route.daily_budget_usd) {
        errors.push(`${p.name}: daily budget reached`);
        this.record({ provider: p.name, ok: false, skipped: true, error: "daily budget reached", ms: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, estimated: false, at });
        continue;
      }
      const timeout = Math.max(1, route.timeout_ms ?? ROUTER_DEFAULTS.timeout_ms);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const c = await Promise.race([
          p.complete(req),
          new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout after ${timeout}ms`)), timeout); }),
        ]);
        if (typeof c?.text !== "string") throw new Error("provider returned no text");
        this.breakers.delete(p.name);
        const estimated = !c.usage;
        const u = c.usage ?? { input_tokens: Math.ceil((req.system.length + req.prompt.length) / 4), output_tokens: Math.ceil(c.text.length / 4) };
        const price = route.price ?? completionPrice(c); // unset: list price by the model that answered
        const cost_usd = (u.input_tokens * price.input_per_mtok + u.output_tokens * price.output_per_mtok) / 1e6;
        this.addSpend(p.name, cost_usd);
        this.record({ provider: p.name, model: c.model, ok: true, ms: this.now() - at, ...u, cost_usd, estimated, at });
        return { ...c, usage: c.usage ?? u };
      } catch (e) {
        const msg = String((e as Error)?.message ?? e).slice(0, 200);
        errors.push(`${p.name}: ${msg}`);
        const b = this.breakers.get(p.name) ?? { failures: 0, open_until: 0 };
        b.failures++;
        if (b.failures >= this.threshold) b.open_until = this.now() + this.cooldown; // a failed half-open trial re-opens at once
        this.breakers.set(p.name, b);
        // A failed call can still have been billed (a truncated or refused reply carries its usage): count it.
        const fu = (e as { usage?: { input_tokens?: unknown; output_tokens?: unknown } })?.usage;
        const fin = Number.isFinite(fu?.input_tokens) ? Number(fu!.input_tokens) : 0, fout = Number.isFinite(fu?.output_tokens) ? Number(fu!.output_tokens) : 0;
        const fprice = route.price ?? completionPrice({ provider: p.name, model: (e as { model?: string })?.model });
        const fcost = (fin * fprice.input_per_mtok + fout * fprice.output_per_mtok) / 1e6;
        if (fcost > 0) this.addSpend(p.name, fcost);
        this.record({ provider: p.name, ok: false, error: msg, ms: this.now() - at, input_tokens: fin, output_tokens: fout, cost_usd: fcost, estimated: false, at });
      } finally { if (timer) clearTimeout(timer); }
    }
    throw new Error(`all AI providers failed: ${errors.join("; ")}`);
  }

  /** Totals over the ledger (or a slice of it, e.g. one run's calls). */
  static totals(rs: CallRecord[]) {
    const ok = rs.filter((r) => r.ok);
    return { calls: ok.length, failures: rs.filter((r) => !r.ok && !r.skipped).length, skipped: rs.filter((r) => r.skipped).length,
      // Billed failures (truncated, refused) count: tokens and dollars are summed over every record.
      input_tokens: rs.reduce((s, r) => s + r.input_tokens, 0), output_tokens: rs.reduce((s, r) => s + r.output_tokens, 0),
      cost_usd: Math.round(rs.reduce((s, r) => s + r.cost_usd, 0) * 1e6) / 1e6 };
  }
}
