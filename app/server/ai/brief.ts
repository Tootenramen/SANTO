// Case handover brief (ai lane IDEAS, 2026-10-27; what Tines Workbench and Torq sell as an AI case summary): everything a
// new analyst needs to pick a case up, built deterministically from the store (no model, no cost, reproducible): state
// and SLA, what the AI concluded on each linked run (with the floor's second reading), what waits on a human, what humans
// did, the evidence, and the open questions. Read-only over the case tables (owned by core). Untrusted text (titles,
// comments, model summaries) is made markdown-inert and clipped; the brief adds no authority.
import type { DatabaseSync } from "node:sqlite";
import { nextChecks } from "./guidance.ts";
import { oneLine } from "./harden.ts";
import { marked } from "./explain.ts";

type AgentOut = { status?: string; stop_reason?: string; final?: { verdict?: string; severity?: string; confidence?: number; summary?: string; findings?: { claim?: string }[] }; escalate_reasons?: string[]; proposed_actions?: { tool?: string }[]; floor?: { verdict?: string; severity?: string; disagreements?: string[] } };

export type Brief = {
  case_id: string; headline: string; state: string; sla: string;
  ai: { run_id: string; conclusion: string; second_reading?: string; escalations: string[] }[];
  waiting_on_humans: string[]; human_activity: string[]; evidence: string[]; open_questions: string[];
  markdown: string;
};

const inert = (s: unknown, n = 200) => { const t = oneLine(String(s ?? "")); return (t.length > n ? `${t.slice(0, n)}...` : t).replace(/[\\`*_[\]<>|#!]/g, (c) => `\\${c}`); };
const ago = (ms: number) => { const h = ms / 3_600_000; return h < 1 ? `${Math.max(0, Math.round(ms / 60_000))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`; };

export function caseBrief(db: DatabaseSync, caseId: string, now: number): Brief | { error: string } {
  const c = db.prepare("SELECT * FROM cases WHERE id = ?").get(caseId) as Record<string, unknown> | undefined;
  if (!c) return { error: "no such case" };
  const timeline = db.prepare("SELECT ts, kind, actor, data_json FROM case_timeline WHERE case_id = ? ORDER BY seq").all(caseId) as { ts: number; kind: string; actor: string; data_json: string }[];
  const links = db.prepare("SELECT kind, ref, sha256 FROM case_links WHERE case_id = ? ORDER BY at, kind, ref").all(caseId) as { kind: string; ref: string; sha256: string | null }[];
  const runIds = [...new Set([c.run_id, ...links.filter((l) => l.kind === "run").map((l) => l.ref)].filter((x): x is string => typeof x === "string" && x.length > 0))];
  const eventIds = [...new Set([c.event_id, ...links.filter((l) => l.kind === "evidence").map((l) => l.ref)].filter((x): x is string => typeof x === "string" && x.length > 0))];

  const ai: Brief["ai"] = [], open: string[] = [], waiting: string[] = [];
  const claims: string[] = [];
  for (const run of runIds) {
    for (const s of db.prepare("SELECT step_id, output_json FROM run_steps WHERE run_id = ? AND type = 'agent' ORDER BY idx").all(run) as { step_id: string; output_json: string | null }[]) {
      let o: AgentOut; try { o = JSON.parse(s.output_json ?? "{}") as AgentOut; } catch { continue; }
      const f = o.final;
      claims.push(...(f?.findings ?? []).map((x) => String(x.claim ?? "")), String(f?.summary ?? ""));
      const conclusion = f ? `${String(f.verdict).toUpperCase()} / ${f.severity} / confidence ${typeof f.confidence === "number" ? f.confidence.toFixed(2) : "?"}: ${inert(f.summary, 160)}` : `no conclusion (${inert(o.stop_reason ?? o.status, 40)})`;
      const fl = o.floor?.disagreements?.length ? `deterministic rules read ${o.floor.verdict} / ${o.floor.severity}` : undefined;
      ai.push({ run_id: run, conclusion, ...(fl ? { second_reading: fl } : {}), escalations: (o.escalate_reasons ?? []).map((r) => inert(r, 160)) });
      if (fl) open.push(`AI and rules disagree on run ${run}: decide which reading holds`);
      if (!f) open.push(`the investigation on run ${run} did not conclude`);
    }
    for (const a of db.prepare("SELECT id, message, status, requested_at FROM approvals WHERE run_id = ? ORDER BY requested_at").all(run) as { id: string; message: string; status: string; requested_at: number }[])
      if (a.status === "pending") waiting.push(`approval ${a.id} on run ${run}, waiting ${ago(now - a.requested_at)}: ${inert(a.message, 140)}`);
  }

  // A step can succeed, or fail partway, while a reply never showed that the change was accepted: a containment must not read as done.
  const unsure: string[] = [];
  for (const run of runIds)
    for (const s of db.prepare("SELECT step_id, input_json FROM run_steps WHERE run_id = ? AND status IN ('succeeded', 'failed') ORDER BY idx").all(run) as { step_id: string; input_json: string | null }[]) {
      const calls = marked(s.input_json).unconfirmed;
      if (calls.length) unsure.push(`the reply to ${inert(calls.join(", "), 120)} does not show that the service accepted the change (run ${/^[A-Za-z0-9_-]{1,60}$/.test(run) ? run : "unknown"}, step "${inert(s.step_id, 60)}"): check in the other system whether it happened`);
    }
  if (unsure.length > 5) unsure.splice(5, unsure.length, `${unsure.length - 5} more step(s) on this case have a call the reply does not confirm: see the run pages`);

  const human = timeline.filter((t) => t.actor !== "engine" && t.actor !== "system");
  const comments = human.filter((t) => t.kind === "comment");
  const activity = human.filter((t) => !["comment", "evidence", "created"].includes(t.kind)).map((t) => { // evidence and opening have their own lines
    let d: Record<string, unknown> = {}; try { d = JSON.parse(t.data_json); } catch { /* keep empty */ }
    const what = t.kind === "status" ? `status -> ${inert(d.to ?? d.status, 30)}` : t.kind === "assigned" ? `assigned to ${inert(d.assignee ?? d.to ?? "nobody", 60)}` : inert(t.kind, 30);
    return `${ago(now - t.ts)} ago, ${inert(t.actor, 60)}: ${what}`;
  });
  if (comments.length) activity.push(`${comments.length} comment(s); latest by ${inert(comments.at(-1)!.actor, 60)}: ${inert((() => { try { return JSON.parse(comments.at(-1)!.data_json).text; } catch { return ""; } })(), 200)}`);
  const evidence = eventIds.map((id) => { const l = links.find((x) => x.kind === "evidence" && x.ref === id); return `event ${id}${l?.sha256 ? ` (sha256 ${l.sha256.slice(0, 16)}...)` : ""}`; });

  const status = String(c.status), resolved = /resolved|closed/.test(status);
  const sla = c.sla_breached_at ? `BREACHED ${ago(now - Number(c.sla_breached_at))} ago` : c.sla_due_at ? (Number(c.sla_due_at) > now ? `due in ${ago(Number(c.sla_due_at) - now)}` : "due now") : "no SLA";
  if (!resolved && !c.assignee) open.push("nobody is assigned");
  if (!resolved && c.sla_breached_at) open.push("the SLA is breached");
  if (!evidence.length) open.push("no evidence is attached");
  for (const n of nextChecks(claims)) for (const q of n.guide.check.slice(0, 2)) open.push(`${n.tactic}: ${q}`);

  // A run that did not finish comes first: the next shift must not take what it was going to do as done.
  const unfinished = new Map<string, string>();
  for (const t of timeline) {
    if (t.kind !== "run_failed" || t.actor !== "engine") continue;
    let d: { run?: unknown; error?: unknown } = {}; try { d = JSON.parse(t.data_json) as typeof d; } catch { /* keep empty */ }
    const run = String(d.run ?? "");
    unfinished.set(/^[A-Za-z0-9_-]{1,60}$/.test(run) ? run : "unknown", inert(d.error ?? "no error recorded", 160));
  }
  const stopped = [...unfinished].slice(-5).map(([run, why]) => `a run on this case did not finish (run ${run}: ${why}): check what it did and did not do`);
  if (unfinished.size > 5) stopped.push(`${unfinished.size - 5} more run(s) on this case did not finish: see the timeline`);
  open.unshift(...stopped, ...unsure);

  const headline = `${inert(c.title, 120)} (${inert(c.severity, 12)}, ${inert(status, 20)}, opened ${ago(now - Number(c.created_at))} ago)`;
  const state = `${inert(status, 20)}; ${c.assignee ? `assigned to ${inert(c.assignee, 60)}` : "unassigned"}${c.merged_into ? `; merged into ${inert(c.merged_into, 40)}` : ""}`;
  const md = [
    `### Case brief: ${headline}`, "", `State: ${state}. SLA: ${sla}.`, "",
    "What the AI concluded:", ...(ai.length ? ai.flatMap((a) => [`- run ${a.run_id}: ${a.conclusion}`, ...(a.second_reading ? [`  - second reading: ${a.second_reading}`] : []), ...a.escalations.map((e) => `  - escalated: ${e}`)]) : ["- no AI investigation on this case"]), "",
    "Waiting on a human:", ...(waiting.length ? waiting.map((w) => `- ${w}`) : ["- nothing"]), "",
    "What people did:", ...(activity.length ? activity.map((x) => `- ${x}`) : ["- nothing yet"]), "",
    "Evidence:", ...(evidence.length ? evidence.map((e) => `- ${e}`) : ["- none"]), "",
    "Open questions:", ...(open.length ? open.map((q) => `- ${q}`) : ["- none"]), "",
    "Built from the case record (no model). AI conclusions are untrusted: verify before acting.",
  ].join("\n");
  return { case_id: caseId, headline, state, sla, ai, waiting_on_humans: waiting, human_activity: activity, evidence, open_questions: open, markdown: md };
}
