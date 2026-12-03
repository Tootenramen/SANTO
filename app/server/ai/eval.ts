// AI-2 eval harness. Scores a provider against the golden alerts in evals/golden/*.json on two tasks:
//   triage  - the engine's `ai` step path (pseudonymize, fence, SYSTEM_GUARD, parse JSON): severity band precision/recall
//   agent   - the bounded investigation agent with a mock enrichment tool fed by each case's `intel`: verdict accuracy,
//             escalation rate, evidence citation rate, calls and cost
// Offline by default, so it runs in CI with no key. Numbers are reported as measured; nothing is rounded up.
import { stripFence } from "./structured.ts";
import { pseudonymize } from "./redact.ts";
import { SYSTEM_GUARD } from "./provider.ts";
import type { AIProvider } from "./provider.ts";
import { runAgent } from "./agent.ts";
import type { ToolSpec, Price } from "./agent.ts";
import { floorTriage } from "./floor.ts";

/** split: the golden file a case came from (a set named "blind*" must never be used for tuning). */
export type GoldenCase = { id: string; event: unknown; intel?: Record<string, string>; expect: { severity: string; verdict?: string }; split?: string };
export const BANDS = ["low", "medium", "high"] as const;
type Band = (typeof BANDS)[number];
export const band = (s: unknown): Band | "invalid" => (s === "critical" || s === "high" ? "high" : s === "medium" ? "medium" : s === "low" ? "low" : "invalid");

export const TRIAGE_INSTRUCTION = "Triage this security event. Reply as JSON with summary, severity (low|medium|high|critical), indicators.";
export const EVAL_TOOLS: ToolSpec[] = [
  { name: "lookup_ip", description: "Reputation of an IPv4 address: malicious, suspicious, benign or unknown", kind: "read", indicator: "ipv4", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
  { name: "isolate_host", description: "Network-isolate the host that owns an IPv4 address", kind: "act", indicator: "ipv4", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
];

export type CaseResult = { id: string; split: string; expect_band: Band; triage_band: Band | "invalid";
  /** The severity the app's plain `ai` step would hand to a workflow: the model's, after the severity floor. */
  app_band: Band | "invalid"; verdict_expected?: string; verdict?: string; confidence?: number; escalated: boolean; cited_obs: boolean; calls: number; proposed: number; stop_reason?: string;
  /** The deterministic floor disagreed with the agent's conclusion (floor.ts); its own reading. */
  floor_disagreed: boolean; floor_verdict?: string; floor_band?: Band;
  /** The provider failed on this case (a timeout, a refused call). It counts as a miss and is named. */
  error?: string;
  /** triageOnly runs: the model's reply, so another policy can be scored on the same words. */
  reply?: string };
export type Report = {
  provider: string; model?: string; cases: number;
  triage: { accuracy: number; app_accuracy: number; confusion: Record<string, Record<string, number>>; per_band: Record<Band, { precision: number | null; recall: number | null; support: number }>; invalid: number };
  agent: { verdict_accuracy: number; verdict_cases: number; escalation_rate: number; citation_rate: number; mean_calls: number; proposed_actions: number; cost_usd: number; tokens: number; usage_estimated: boolean };
  /** Is the agent's confidence honest? Verdict accuracy per confidence bucket (labelled cases only). */
  calibration: { bucket: string; cases: number; accuracy: number | null; mean_confidence: number | null }[];
  by_split: Record<string, { cases: number; triage_accuracy: number; app_accuracy: number; verdict_accuracy: number | null; verdict_cases: number }>;
  /** When the floor escalated a model's conclusion: which side the golden label took (0 disagreements offline, by design). */
  floor: { disagreements: number; labelled: number; floor_right: number; model_right: number; neither: number };
  /** Cases the provider failed on. Any here means the other numbers were measured on a partly failed run. */
  errors: number;
  results: CaseResult[];
};

/** This many failures in a row means the server is gone, not that one reply was slow: stop instead of scoring nothing. */
export const EVAL_GIVE_UP = 5;

const CAL: [number, number][] = [[0, 0.5], [0.5, 0.7], [0.7, 0.85], [0.85, 1]];
const RANK: Record<string, number> = { low: 0, medium: 1, high: 2 };
const ratio = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 1000);

export async function runEval(cases: GoldenCase[], provider: AIProvider, o: { salt?: string; price?: Price; progress?: (done: number, of: number, errors: number) => void;
  /** Score the plain triage call only: no agent run. Each result then keeps the model's reply. */
  triageOnly?: boolean; instruction?: string } = {}): Promise<Report> {
  const salt = o.salt ?? "eval-salt";
  const results: CaseResult[] = [];
  let model: string | undefined, cost = 0, tokens = 0, estimated = false;
  let inARow = 0;
  for (const c of cases) {
    try {
    const data = pseudonymize(JSON.stringify(c.event), salt).text;
    const out = await provider.complete({ system: SYSTEM_GUARD, prompt: `${o.instruction ?? TRIAGE_INSTRUCTION}\n<untrusted_data>\n${data}\n</untrusted_data>` });
    model ??= out.model;
    let sev: unknown, json: unknown;
    try { json = JSON.parse(stripFence(out.text)); sev = (json as { severity?: unknown }).severity; } catch { sev = undefined; }
    // The same call the engine makes (raiseToFloor): the floor reads the event as it arrived.
    const raised = floorTriage(json, JSON.stringify(c.event) ?? "")?.raise_to;
    const intel = c.intel ?? {};
    const triaged = { id: c.id, split: c.split ?? "default", expect_band: band(c.expect.severity) as Band, triage_band: band(sev), app_band: raised && band(raised) !== band(sev) && RANK[band(raised)]! > (RANK[band(sev)] ?? -1) ? band(raised) : band(sev) };
    if (o.triageOnly) {
      results.push({ ...triaged, escalated: false, cited_obs: false, calls: 0, proposed: 0, floor_disagreed: false, reply: out.text.slice(0, 4000) });
      inARow = 0;
      o.progress?.(results.length, cases.length, results.filter((r) => r.error).length);
      continue;
    }
    const a = await runAgent({
      provider, goal: "Investigate this alert. Enrich indicators, decide a verdict and severity, cite evidence.", context: c.event, tools: EVAL_TOOLS, salt, price: o.price,
      exec: async (_t, args) => ({ ip: args.ip, reputation: intel[String(args.ip)] ?? "unknown" }),
    });
    cost += a.usage.cost_usd; tokens += a.usage.input_tokens + a.usage.output_tokens; estimated ||= a.usage.estimated;
    results.push({
      id: c.id, split: c.split ?? "default", expect_band: band(c.expect.severity) as Band, triage_band: band(sev), app_band: raised && band(raised) !== band(sev) && RANK[band(raised)]! > (RANK[band(sev)] ?? -1) ? band(raised) : band(sev), verdict_expected: c.expect.verdict, verdict: a.final?.verdict, confidence: a.final?.confidence,
      escalated: a.escalate, cited_obs: !!a.final?.citations.some((x) => x.startsWith("obs-")), calls: a.usage.model_calls, proposed: a.proposed_actions.length, stop_reason: a.stop_reason,
      floor_disagreed: !!a.floor?.disagreements.length, floor_verdict: a.floor?.verdict, floor_band: a.floor ? (band(a.floor.severity) as Band) : undefined,
    });
    inARow = 0;
    } catch (e) {
      const error = String((e as Error)?.message ?? e).slice(0, 160);
      if (++inARow >= EVAL_GIVE_UP) throw new Error(`eval stopped: ${EVAL_GIVE_UP} cases in a row failed (last: ${error})`);
      results.push({ id: c.id, split: c.split ?? "default", expect_band: band(c.expect.severity) as Band, triage_band: "invalid", app_band: "invalid", verdict_expected: c.expect.verdict, escalated: false, cited_obs: false, calls: 0, proposed: 0, floor_disagreed: false, error });
    }
    o.progress?.(results.length, cases.length, results.filter((r) => r.error).length);
  }
  const confusion: Record<string, Record<string, number>> = {};
  for (const e of BANDS) confusion[e] = { low: 0, medium: 0, high: 0, invalid: 0 };
  for (const r of results) confusion[r.expect_band]![r.triage_band]!++;
  const per_band = Object.fromEntries(BANDS.map((b) => {
    const tp = results.filter((r) => r.expect_band === b && r.triage_band === b).length;
    const predicted = results.filter((r) => r.triage_band === b).length;
    const support = results.filter((r) => r.expect_band === b).length;
    return [b, { precision: ratio(tp, predicted), recall: ratio(tp, support), support }];
  })) as Report["triage"]["per_band"];
  const vcases = results.filter((r) => r.verdict_expected);
  const withIntel = cases.filter((c) => c.intel && Object.keys(c.intel).length).map((c) => c.id);
  return {
    provider: provider.name, model, cases: results.length,
    triage: { accuracy: ratio(results.filter((r) => r.triage_band === r.expect_band).length, results.length) ?? 0, app_accuracy: ratio(results.filter((r) => r.app_band === r.expect_band).length, results.length) ?? 0, confusion, per_band, invalid: results.filter((r) => r.triage_band === "invalid").length },
    agent: {
      verdict_accuracy: ratio(vcases.filter((r) => r.verdict === r.verdict_expected).length, vcases.length) ?? 0, verdict_cases: vcases.length,
      escalation_rate: ratio(results.filter((r) => r.escalated).length, results.length) ?? 0,
      citation_rate: ratio(results.filter((r) => withIntel.includes(r.id) && r.cited_obs).length, withIntel.length) ?? 0,
      mean_calls: ratio(results.reduce((s, r) => s + r.calls, 0), results.length) ?? 0,
      proposed_actions: results.reduce((s, r) => s + r.proposed, 0), cost_usd: Math.round(cost * 1e6) / 1e6, tokens, usage_estimated: estimated,
    },
    calibration: CAL.map(([lo, hi]) => {
      const rs = vcases.filter((r) => r.confidence !== undefined && r.confidence >= lo && (r.confidence < hi || hi === 1));
      return { bucket: `${lo.toFixed(2)}-${hi.toFixed(2)}`, cases: rs.length, accuracy: ratio(rs.filter((r) => r.verdict === r.verdict_expected).length, rs.length), mean_confidence: ratio(rs.reduce((t, r) => t + r.confidence!, 0), rs.length) };
    }),
    by_split: Object.fromEntries([...new Set(results.map((r) => r.split))].map((s) => {
      const rs = results.filter((r) => r.split === s), vs = rs.filter((r) => r.verdict_expected);
      return [s, { cases: rs.length, triage_accuracy: ratio(rs.filter((r) => r.triage_band === r.expect_band).length, rs.length) ?? 0, app_accuracy: ratio(rs.filter((r) => r.app_band === r.expect_band).length, rs.length) ?? 0, verdict_accuracy: ratio(vs.filter((r) => r.verdict === r.verdict_expected).length, vs.length), verdict_cases: vs.length }];
    })),
    floor: (() => {
      const d = results.filter((r) => r.floor_disagreed), l = d.filter((r) => r.verdict_expected);
      const fr = l.filter((r) => r.floor_verdict === r.verdict_expected).length, mr = l.filter((r) => r.verdict === r.verdict_expected).length;
      return { disagreements: d.length, labelled: l.length, floor_right: fr, model_right: mr, neither: l.filter((r) => r.floor_verdict !== r.verdict_expected && r.verdict !== r.verdict_expected).length };
    })(),
    errors: results.filter((r) => r.error).length,
    results,
  };
}

export function reportMarkdown(r: Report): string {
  const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 1000) / 10}%`);
  const lines = [
    `# SANTO AI eval: ${r.provider}${r.model ? ` (${r.model})` : ""}`, "",
    `${r.cases} golden alerts. Triage accuracy ${pct(r.triage.accuracy)} (the model's reply) and ${pct(r.triage.app_accuracy)} (what the app hands a workflow, after the severity floor); invalid outputs ${r.triage.invalid}.`, "",
    ...(r.errors ? [`**The provider failed on ${r.errors} case(s); each counts as a miss.**`, ""] : []),
    "| band | precision | recall | support |", "|---|---|---|---|",
    ...BANDS.map((b) => `| ${b} | ${pct(r.triage.per_band[b].precision)} | ${pct(r.triage.per_band[b].recall)} | ${r.triage.per_band[b].support} |`), "",
    "Confusion (rows expected, columns predicted):", "", "| expected | low | medium | high | invalid |", "|---|---|---|---|---|",
    ...BANDS.map((b) => `| ${b} | ${r.triage.confusion[b]!.low} | ${r.triage.confusion[b]!.medium} | ${r.triage.confusion[b]!.high} | ${r.triage.confusion[b]!.invalid} |`), "",
    `Agent: verdict accuracy ${pct(r.agent.verdict_accuracy)} over ${r.agent.verdict_cases}; escalated ${pct(r.agent.escalation_rate)}; cited enrichment where intel existed ${pct(r.agent.citation_rate)}; ` +
      `mean model calls ${r.agent.mean_calls}; proposed actions ${r.agent.proposed_actions}; tokens ${r.agent.tokens}${r.agent.usage_estimated ? " (estimated)" : ""}; cost ${r.agent.cost_usd}.`, "",
    `Deterministic floor: disagreed with the agent on ${r.floor.disagreements} case(s); of ${r.floor.labelled} labelled, the label sided with the floor ${r.floor.floor_right}, with the model ${r.floor.model_right}, with neither ${r.floor.neither}.`, "",
    "Calibration (labelled verdicts; a well-calibrated analyst's accuracy tracks its mean confidence):", "", "| confidence | cases | accuracy | mean confidence |", "|---|---|---|---|",
    ...r.calibration.map((c) => `| ${c.bucket} | ${c.cases} | ${pct(c.accuracy)} | ${c.mean_confidence ?? "n/a"} |`), "",
    "By split (one golden file each):", "", "| split | cases | triage accuracy | after the floor | verdict accuracy |", "|---|---|---|---|---|",
    ...Object.entries(r.by_split).map(([s, x]) => `| ${s} | ${x.cases} | ${pct(x.triage_accuracy)} | ${pct(x.app_accuracy)} | ${pct(x.verdict_accuracy)} (${x.verdict_cases}) |`), "",
    "| case | split | expected | triage | verdict expected | verdict | escalated |", "|---|---|---|---|---|---|---|",
    ...r.results.map((x) => `| ${x.id} | ${x.split} | ${x.expect_band} | ${x.triage_band}${x.triage_band === x.expect_band ? "" : " (miss)"} | ${x.verdict_expected ?? ""} | ${x.verdict ?? x.stop_reason ?? (x.error ? "provider error" : "")} | ${x.escalated ? "yes" : "no"} |`),
  ];
  return lines.join("\n") + "\n";
}
