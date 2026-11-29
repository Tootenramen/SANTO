// ===== Runs: list, step timeline, UNTRUSTED AI blocks, taint markers, the "why" explainer =====

const RUN_FILTERS = [["", "All"], ["waiting_approval", "Waiting"], ["failed", "Failed"], ["succeeded", "Succeeded"], ["rejected", "Rejected"]];
ROUTES.runs = {
  title: "Runs", live: true,
  async render(arg) {
    await refreshCounts();
    if (arg) return runDetail(arg);
    const f = store.get("runs.filter", "");
    const [rows, queue] = await Promise.all([api("GET", "/api/runs?limit=200" + (f ? "&status=" + f : "")), api("GET", "/api/queue").catch(() => null)]);
    return h("div", null,
      pageHead("Runs", "Each event that matches a workflow starts a run. Open one to see every step, what the AI said, and why it went the way it did.",
        h("div", { class: "chips", role: "group", "aria-label": "Filter by status" }, RUN_FILTERS.map(([v, l]) => h("button", { type: "button", class: "chip", "aria-pressed": f === v ? "true" : "false", onclick: () => { store.set("runs.filter", v); render(true); } }, l)))),
      h("div", { class: "board stack" }, queueWarning(queue), rows.length ? h("div", { class: "tbl-wrap" }, h("table", null,
        h("thead", null, h("tr", null, ["Started", "Workflow", "Status", "Took", "Note", "Run"].map((c) => h("th", { scope: "col", class: c === "Took" || c === "Note" ? "hide-sm" : null }, c)))),
        h("tbody", null, rows.map((r) => h("tr", null,
          h("td", { title: fmtTime(r.created_at) }, ago(r.created_at)), h("td", null, wfName(r.workflow_id)), h("td", null, statusBadge(r.status)),
          h("td", { class: "hide-sm" }, dur(r.created_at, r.finished_at)), h("td", { class: "hide-sm muted", style: "max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, r.error || ""),
          h("td", null, h("a", { class: "mono", href: "#/runs/" + r.id }, short(r.id, 12))))))))
        : empty("run", f ? "No runs with that status" : "No runs yet", f ? "Try another filter." : "Runs start when an event matches an enabled workflow. Send a sample event to a hook to see one.",
          h("a", { class: "btn", href: "#/hooks" }, "Go to hooks"))));
  },
};

// A failed run can be started again by a person (the server's dead-letter queue, once per failed run). It begins at the
// first step with the version this run used, so the dialog says what will be done twice and which fix it will not pick up.
function requeueWarning(run, current) {
  const acted = run.steps.filter((s) => s.status === "succeeded" && ["http", "action", "case", "foreach", "agent"].includes(s.type)).map((s) => `"${s.step_id}"`);
  return ["A new run starts for the same event, from the first step. This one stays as failed. Approvals are asked again.",
    acted.length ? `These steps already finished and may do their work a second time: ${acted.join(", ")}.` : "",
    "The step that failed may already have reached another system.",
    current && current !== run.workflow_version ? `It runs version ${run.workflow_version}, the one this run used, not your newer version ${current}. A change you made since is not included.` : `It runs version ${run.workflow_version}, the one this run used.`,
  ].filter(Boolean).join(" ");
}
function requeueControl(run, current, letters) {
  if (run.status !== "failed") return null;
  if (!letters) return notLoaded("Whether this run can be started again");
  const entry = letters.find((x) => x.run_id === run.id);
  if (!entry) return null;
  if (entry.requeued_run) return h("p", { class: "muted", style: "margin:0", "data-testid": "requeued" }, "Started again as ", h("a", { class: "mono", href: "#/runs/" + entry.requeued_run }, short(entry.requeued_run, 12)), ".");
  if (!can("runs.replay")) return null;
  const again = async () => {
    if (!(await confirmDialog("Run this again from the start?", requeueWarning(run, current), "Run it again", true))) return;
    try { const r = await api("POST", "/api/dead-letters/" + run.id + "/requeue"); toast("Started again", "A new run is under way.", "ok", "replay"); go("runs", r.run); }
    catch (e) { fail(e); render(true); }
  };
  return h("div", { class: "row" }, h("button", { class: "btn", type: "button", "data-testid": "requeue", onclick: again }, icon("replay"), "Run again from the start"));
}

// The engine refuses new events when too many runs wait for a slot. That is data not coming in, so it is said out loud.
// Nothing is shown when there is no wait; a status that could not be read shows nothing and claims nothing.
function queueWarning(q) {
  if (!q || (!q.saturated && !q.queued)) return null;
  return h("p", { class: "warnline", style: q.saturated ? "margin:0;background:var(--bad-bg);color:var(--bad)" : "margin:0", role: q.saturated ? "alert" : "status", "data-testid": "queue-warning" }, icon("alert"),
    h("span", { style: "flex:1;min-width:0" }, q.saturated
      ? `The run queue is full (${plural(q.queued, "run")} waiting). Until it drains, hooks are refusing new events with "try again later" (429) and storing nothing. A sender that does not retry loses that event.`
      : `${plural(q.queued, "run")} waiting for a free slot; ${q.active} running now.`));
}

const parseJ = (s) => { if (s === null || s === undefined) return undefined; try { return JSON.parse(s); } catch { return s; } };
function explainFailure(err) {
  const e = String(err || "");
  if (e.includes("tainted_input_requires_approval")) return "Blocked by the taint rule: this step tried to send data derived from an AI answer without a human approving it first. Add an approval step after the AI step.";
  const out = /egress_blocked \(([a-z_]+)\): ([^[]*)/.exec(e);
  if (out && /^(private|metadata)_address$/.test(out[1])) return "Blocked by the egress guard: the address is private or a cloud metadata endpoint.";
  if (out && out[1] === "not_allowlisted") return `Blocked by egress control: ${out[2].trim()}. If that destination is right, add its host to the workflow's allowed hosts, or to the pack's for a pack action.`;
  if (out) return `Blocked by egress control: ${out[2].trim()}.`;
  if (e.includes("ai_output_invalid")) return "The AI answer did not include the required keys, so the step failed rather than passing on a malformed answer.";
  // The engine reports these three as expression errors too, and the field names are not what is wrong with them.
  const held = /^expression: secret (\w+) is not available to (workflow|pack) /.exec(e);
  if (held) return `The limit on the secret ${held[1]} does not include this ${held[2] === "pack" ? "pack or workflow" : "workflow"}, so this step sent nothing. An admin can change the limit under Settings, Secrets, Limit.`;
  const absent = /^expression: unknown secret (\w+)/.exec(e);
  if (absent) return `The secret ${absent[1]} that this step uses does not exist. Add it under Settings.`;
  const moved = /^expression: url: (\{\{[\s\S]*?\}\}) would send the request to a different address/.exec(e);
  if (moved) return `Nothing was sent: what ${moved[1]} put into the web address would have changed where the request goes (in the path it was empty, "." or "..", or held "?" or "#"). Look at what the event sent in that field.`;
  if (e.startsWith("expression")) return "A {{ field }} or condition could not be evaluated. Check the field names in the builder.";
  if (/^http \d+/.test(e)) return `The remote API answered ${e.slice(5)}. Turn on "keep going on a non-2xx response" if that is expected.`;
  return e;
}
function stepWhy(s, def, run) {
  const out = parseJ(s.output_json), inp = parseJ(s.input_json);
  switch (s.status) {
    case "skipped": return `Skipped: its condition ${def && def.when ? `"${def.when}" ` : ""}was false for this event.`;
    case "waiting_approval": return "Paused here until a human approves or rejects.";
    case "rejected": return `Rejected by ${(inp && inp.by) || "a human"}. The run stopped here.`;
    case "failed": return explainFailure(s.error);
  }
  switch (s.type) {
    case "ai": return `Asked the AI${out && out.provider ? ` (${out.provider}${out.model ? " · " + out.model : ""})` : ""}. ${out && out.redactions ? `${out.redactions} personal value${out.redactions === 1 ? " was" : "s were"} pseudonymized before sending. ` : ""}The answer is untrusted data.`;
    case "approval": return `Approved by ${(out && out.approved_by) || (inp && inp.by) || "a human"}.`;
    case "http": return out ? `Called ${inp && inp.method} ${inp && inp.url} and got ${out.status}. Secrets in the request are masked.` : "Called the API.";
    case "case": return out ? `Opened case "${out.title}" (${out.severity}).` : "Opened a case.";
    case "set": return "Stored values for later steps.";
    case "log": return "Wrote a log line.";
  }
  return "";
}

async function runDetail(id) {
  // the run, plus (on servers that have them) the deterministic explainer (AI-6) and the AI cost ledger (AI-4)
  const [run, why, cost, comps] = await Promise.all([api("GET", "/api/runs/" + id), api("GET", `/api/runs/${id}/explain`).catch(() => null), api("GET", `/api/runs/${id}/costs`).catch(() => null), api("GET", `/api/runs/${id}/compensations`).catch((e) => (e.status === 404 ? [] : null))]);
  const w = S.workflows.find((x) => x.id === run.workflow_id);
  const sameVersion = w && w.version === run.workflow_version;
  // label and taint the steps from the version this run is on: today's definition would drop or rename them
  const old = w && !sameVersion ? (await api("GET", `/api/workflows/${w.id}/versions`).catch(() => [])).find((v) => v.version === run.workflow_version) : null;
  const defs = sameVersion ? w.workflow.steps : old ? old.workflow.steps : [];
  // taint: which AI steps' output each step reads, and whether an approval happened in between
  const aiIdx = {}; defs.forEach((d, i) => { for (const id of aiSources(d)) aiIdx[id] = i; });
  const taintOf = (i) => {
    const d = defs[i]; if (!d) return null;
    if (aiSources(d).length) return { self: true };
    const txt = JSON.stringify(d);
    const src = Object.keys(aiIdx).filter((k) => aiIdx[k] < i && txt.includes(`steps.${k}.`));
    if (!src.length) return null;
    // only an approval a person actually gave counts: one whose condition was false is recorded as skipped
    const approved = src.every((k) => run.steps.some((x) => x.type === "approval" && x.status === "succeeded" && x.idx > aiIdx[k] && x.idx < i));
    // still ahead: an unconditional approval sits in between and the run has not finished, so say it is waiting, not missing
    const ahead = !approved && ["queued", "running", "waiting_approval"].includes(run.status) && src.every((k) => defs.slice(aiIdx[k] + 1, i).some((x) => x.type === "approval" && !x.when));
    return { src, approved, ahead };
  };
  // investigation reports for finished agent steps (cited evidence, FR33 F4); a missing report just means no card
  const reports = {};
  await Promise.all(run.steps.filter((s) => s.type === "agent" && s.status === "succeeded").map((s) => api("GET", `/api/runs/${id}/steps/${s.step_id}/report`).then((r) => { reports[s.step_id] = r; }).catch(() => null)));
  const letters = run.status === "failed" ? await api("GET", "/api/dead-letters?limit=500").catch(() => null) : [];
  const byIdx = new Map(run.steps.map((s) => [s.idx, s]));
  const items = defs.length ? defs.map((d, i) => byIdx.get(i) || { idx: i, step_id: d.id, type: d.type, status: i < run.cursor ? "skipped" : "not reached" }) : run.steps;
  if (items.some((s) => (isAiStep(s) || aiSources(defs[s.idx]).length) && s.status === "succeeded")) setFlag("untrusted");
  const pendingApproval = run.status === "waiting_approval";

  const summaryLine = {
    succeeded: `Finished in ${dur(run.started_at || run.created_at, run.finished_at)}. Every step is recorded below and on the audit chain.`,
    failed: `Stopped at step ${run.cursor + 1}. ${explainFailure((run.error || "").replace(/^[^:]+: /, ""))}`,
    rejected: "A human rejected an approval, so nothing after it ran.",
    waiting_approval: "Waiting for a human decision. Nothing after the approval step runs until then.",
    running: "Running now.", queued: "Queued.",
  }[run.status] || "";

  return h("div", null,
    pageHead(wfName(run.workflow_id), `Run ${run.id} · started ${fmtTime(run.created_at)}`,
      statusBadge(run.status),
      pendingApproval ? h("a", { class: "btn primary", href: "#/approvals" }, icon("approve"), "Decide now") : null,
      h("button", { class: "btn", type: "button", onclick: () => openEvent(run.event_id) }, icon("event"), "Triggering event"),
      ["succeeded", "failed", "rejected"].includes(run.status) ? h("button", { class: "btn", type: "button", id: "run-receipt", title: "A signed record of this run that anyone can verify offline with scripts/verify-receipt.ts", onclick: () => downloadAuthed(`/api/runs/${run.id}/receipt`, `receipt-${run.id}.json`, "application/json") }, icon("shield"), "Download proof") : null,
      h("a", { class: "btn ghost", href: "#/runs" }, "All runs")),
    h("div", { class: "board stack" },
      h("div", { class: run.status === "failed" || run.status === "rejected" ? "warnline" : "okline", style: run.status === "failed" ? "background:var(--bad-bg);color:var(--bad)" : null, "data-testid": "run-why" }, h("b", null, "Why: "), why && why.headline ? why.headline : summaryLine),
      why && (why.lines.length || why.fixes.length) ? h("details", { class: "io", "data-testid": "run-explain" }, h("summary", null, "How we know (" + plural(why.lines.length, "fact") + ", no AI involved)"),
        h("ol", { class: "explain" }, why.lines.map((l) => h("li", null, h("span", null, l.text), l.cites.length ? h("span", { class: "cites" }, l.cites.map((c) => h("span", { class: "b mono", title: "Based on " + c }, c))) : null))),
        why.fixes.length ? h("div", { class: "stack", style: "gap:4px;margin-top:8px" }, h("b", { style: "font-size:13px" }, "How to fix it"), h("ul", { style: "margin:0;padding-left:18px;font-size:13.5px" }, why.fixes.map((x) => h("li", null, x)))) : null) : null,
      cost && cost.calls && cost.calls.length ? h("p", { class: "muted", style: "margin:0;font-size:13px", "data-testid": "run-cost" }, icon("ai"), ` AI: ${plural(cost.calls.length, "call")} · ${cost.input_tokens.toLocaleString()} in / ${cost.output_tokens.toLocaleString()} out tokens · USD ${cost.cost_usd.toFixed(4)}${cost.calls.some((c) => c.estimated) ? " (estimated)" : ""}${cost.calls.some((c) => !c.ok) ? ` · ${cost.calls.filter((c) => !c.ok).length} failed over to the next provider` : ""}`) : null,
      w && !sameVersion ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, `This run used version ${run.workflow_version}; the workflow is now version ${w.version}. ${old ? "The steps below are the version this run used." : "That version cannot be read, so only the recorded steps are listed."}`) : null,
      requeueControl(run, w && w.version, letters),
      !comps ? notLoaded("Reversible actions") : comps.length || (run.not_undone || []).length ? compensationsCard(run, comps, defs) : null,
      h("ol", { class: "timeline", "aria-label": "Steps" }, items.map((s, i) => {
        const def = defs[i] || {}, m = STEP_META[s.type] || { label: s.type, ic: "dot" };
        const t = taintOf(i), out = parseJ(s.output_json), inp = parseJ(s.input_json);
        const stIcon = { succeeded: "check", failed: "x", rejected: "x", waiting_approval: "wait", skipped: "skip" }[s.status] || m.ic;
        // a loop around an AI step returns the model's replies as its own output
        const isAi = s.type === "ai" || (def.type === "foreach" && isAiStep(def.do));
        const unsure = unconfirmedActions(inp), cut = clippedLine(clippedFields(inp));
        return h("li", { class: "tl " + s.status + (t && !t.approved ? " taint" : "") },
          h("span", { class: "ic", "aria-hidden": "true" }, icon(stIcon)),
          h("div", { class: "body" },
            h("div", { class: "row" }, h("b", null, `${i + 1}. ${m.label}`), h("span", { class: "mono muted", style: "font-size:12px" }, s.step_id), statusBadge(s.status),
              unsure.length ? h("span", { class: "b warn" }, icon("alert"), "not confirmed") : null,
              t && t.self ? h("span", { class: "b warn", title: "Output of this step is untrusted" }, icon("shield"), "untrusted output") : null,
              t && t.src ? h("span", { class: "b " + (t.approved ? "ok" : t.ahead ? "warn" : "bad"), title: "Reads output of AI step(s) " + t.src.join(", ") }, icon("shield"), t.approved ? "AI data · approved" : t.ahead ? "AI data · waits for approval" : "AI data · no approval given") : null,
              s.started_at ? h("span", { class: "muted", style: "font-size:12px;margin-left:auto" }, dur(s.started_at, s.finished_at)) : null),
            h("div", { class: "why" }, stepWhy(s, def, run)),
            s.error ? h("pre", { class: "code", style: "color:var(--bad)" }, s.error) : null,
            unsure.length ? h("p", { class: "warnline", style: "margin:0", "data-testid": "step-unconfirmed" }, icon("alert"), h("span", { style: "flex:1;min-width:0;overflow-wrap:anywhere" }, `The reply to ${unsure.join(", ")} does not show that the service accepted the change. The step still counts as succeeded and the run did not stop for this. Check in the other system whether it happened.`)) : null,
            cut ? h("p", { class: "muted", style: "margin:0;font-size:13px;overflow-wrap:anywhere", "data-testid": "step-clipped" }, cut) : null,
            isAi && out ? h("div", { class: "untrusted" }, h("div", { class: "ub" }, icon("shield"), "Untrusted AI output · rendered as text · cannot act without approval"), h("pre", { class: "code" }, aiReply(s, def, out))) : null,
            isAi ? floorNote(out) : null,
            reports[s.step_id] ? investigationCard(reports[s.step_id], s.step_id, run) : null,
            inp !== undefined && inp !== null ? h("details", { class: "io" }, h("summary", null, "Input"), h("pre", { class: "code" }, pretty(inp))) : null,
            !isAi && out !== undefined && out !== null ? h("details", { class: "io" }, h("summary", null, "Output"), h("pre", { class: "code" }, pretty(out))) : null));
      }))));
}

// FR33 F4: every claim names the evidence behind it. A citation chip lands on the exact observation (or the raw event).
function investigationCard(rep, stepId, run) {
  const evId = (c) => `ev-${stepId}-${c}`;
  const jump = (c) => {
    if (c === "event") { openEvent(run.event_id); return; }
    const el = document.getElementById(evId(c)); if (!el) return;
    const d = el.closest("details"); if (d) d.open = true;
    document.querySelectorAll(".ev.hit").forEach((x) => x.classList.remove("hit"));
    el.classList.add("hit"); el.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const chip = (c) => h("button", { type: "button", class: "b mono cite", title: c === "event" ? "Open the raw event this run was triggered by" : "Show the evidence " + c, onclick: () => jump(c) }, c);
  return h("section", { class: "inv", "data-testid": "investigation", "aria-label": "Investigation" },
    h("div", { class: "row" }, h("b", null, rep.headline), h("span", { class: "b " + (rep.decision === "escalated" ? "bad" : rep.decision === "close-candidate" ? "ok" : "warn") }, rep.decision.replace(/-/g, " "))),
    h("p", { class: "muted", style: "margin:4px 0 8px;font-size:13px" }, rep.decision_reason),
    secondReading(rep),
    rep.findings.length ? h("ul", { class: "findings" }, rep.findings.map((f) => h("li", null, h("span", null, f.claim), h("span", { class: "cites" }, f.citations.map(chip))))) : h("p", { class: "muted" }, "No claim in this investigation is backed by evidence."),
    rep.evidence.length ? h("details", { class: "io" }, h("summary", null, "Evidence (" + rep.evidence.length + ")"),
      h("ol", { class: "evidence" }, rep.evidence.map((e) => h("li", { class: "ev", id: evId(e.id) }, h("b", { class: "mono" }, e.id), " ", h("span", { class: "mono muted" }, e.tool), e.error ? h("span", { class: "b bad" }, e.error) : null, h("pre", { class: "code" }, e.result))))) : null,
    nextChecksBlock(rep), scopePanel(run, rep), replayButton(run, stepId));
}

// A rollback that stops part-way has already changed things: say which undos ran, which failed and which never started.
function rollbackFailure(x) {
  // the server's own wording asks for a field name; the person gets the box to tick when the dialog is opened again
  if (x.body && x.body.shared) return "Another run did the same thing to the same target, and this dialog did not show it. Nothing ran. Close this, open Roll back again, and read which runs.";
  const res = x.body && x.body.results;
  if (!res || !res.length) return (x.body && x.body.error) || x.message;
  const names = (s) => res.filter((r) => r.status === s).map((r) => r.undo);
  const bad = res.find((r) => r.status === "failed");
  return `Stopped. Ran: ${names("done").join(", ") || "none"}. Failed: ${bad ? bad.undo + " (" + bad.error + ")" : "none"}. Not started: ${names("pending").join(", ") || "none"}.`;
}

// What a rollback leaves as it is: finished steps that called out or wrote something and recorded no undo. A loop or a
// parallel step counts when something inside it can act; one the console cannot read (no definition) counts too.
const CAN_ACT = ["http", "action", "table_upsert", "table_delete", "run_workflow"];
function leftInPlace(run, defs, comps) {
  const undoable = new Set(comps.map((c) => c.step_id));
  const acts = (type, def) => {
    if (type === "foreach") return !def || !def.do || acts(def.do.type, def.do);
    if (type === "parallel") return !def || !def.branches || def.branches.some((b) => !undoable.has(b.id) && acts(b.type, b));
    return CAN_ACT.includes(type);
  };
  return run.steps.filter((s) => s.status === "succeeded" && !undoable.has(s.step_id) && acts(s.type, defs[s.idx])).map((s) => s.step_id);
}
// Calls whose reply did not pass the pack's own acceptance rule: the engine marks the call record confirmed:false and the
// step still succeeds. Only the engine's records are read (the step's, or an agent's list of them), never what was sent.
function unconfirmedActions(rec) {
  const records = [rec, ...(rec && Array.isArray(rec.requests) ? rec.requests : [])];
  return records.filter((r) => r && r.confirmed === false && typeof r.pack_sha256 === "string").map((r) => String(r.action));
}
// Text the engine cut to a service's length limit before sending (the pack's clip list). The same records are read as for
// unconfirmed calls. A loop keeps only its unconfirmed calls' records, so a cut inside one may not be listed.
function clippedFields(rec) {
  const records = [rec, ...(rec && Array.isArray(rec.requests) ? rec.requests : [])];
  return records.filter((r) => r && typeof r.pack_sha256 === "string" && Array.isArray(r.clipped) && r.clipped.length).map((r) => `${r.clipped.map(String).join(", ")} (${String(r.action)})`);
}
function clippedLine(list, dry) {
  if (!list.length) return "";
  return `Cut to fit the service's length limit: ${list.join("; ")}. The cut text ends with "…" and the rest ${dry ? "would not be" : "was not"} sent.`;
}
// What a dry run puts where only a real reply (or a value made from one) could say what goes.
const DRY_PLACEHOLDER = "NOT-KNOWN-IN-A-DRY-RUN";
function dryPlaceholderLine(input) {
  return JSON.stringify(input ?? null).includes(DRY_PLACEHOLDER) ? `${DRY_PLACEHOLDER} marks a value the dry run cannot know: it depends on an earlier step, and a dry run gets no replies. It does not show that a real run will have the value.` : "";
}
// What the server knows this run changed and cannot undo: only requests the other system accepted are in it.
function noUndoLine(list) {
  if (!list || !list.length) return "";
  return `SANTO has no undo for what these steps changed: ${list.map((x) => `"${x.step_id}" (${x.action}${x.times > 1 ? `, ${x.times} times` : ""})`).join(", ")}. That stays until you reverse it in the other system.`;
}
// Other runs still holding something this rollback would release (the server matches the undo and its targets).
const sharedRuns = (comps) => [...new Set(comps.filter((c) => c.status === "pending" || c.status === "failed").flatMap((c) => c.shared_with || []))];
function leftWarning(run, defs, comps) {
  const known = new Set((run.not_undone || []).map((x) => x.step_id));
  const left = leftInPlace(run, defs, comps).filter((id) => !known.has(id)), failed = run.steps.filter((s) => s.status === "failed" && CAN_ACT.concat("foreach", "parallel").includes(s.type)).map((s) => s.step_id);
  const quoted = (ids) => ids.map((x) => `"${x}"`).join(", ");
  return [noUndoLine(run.not_undone), left.length ? `${known.size ? "Also not" : "Not"} reversed by this: ${quoted(left)}. ${left.length === 1 ? "It" : "Each"} finished and has no undo here; if it changed something, that stays until you reverse it in the other system. A step that only looked something up changed nothing.` : "",
    failed.length ? `${quoted(failed)} failed, and may still have reached another system. A rollback does not cover that.` : ""].filter(Boolean).join(" ");
}

// Reversible actions a run took: each names the undo it would run. Rolling back is a person's call, needs a reason, and is
// refused below approver (403) or when separation of duties applies (the server explains).
function compensationsCard(run, comps, defs) {
  const todo = comps.filter((c) => c.status === "pending" || c.status === "failed").length;
  const ended = ["succeeded", "failed", "rejected"].includes(run.status);
  const left = leftWarning(run, defs, comps), noUndo = noUndoLine(run.not_undone);
  const open = () => {
    const shared = sharedRuns(comps);
    const sharedOk = shared.length ? h("input", { type: "checkbox", id: "rb-shared", required: true }) : null;
    const note = h("textarea", { class: "input", id: "rb-note", required: true, maxlength: "500", "aria-label": "Why roll this run back?" });
    const err = h("p", { role: "alert", style: "margin:0;min-height:1.2em;color:var(--bad);font-size:13px" });
    let close;
    close = modal("Roll back this run?", h("form", { class: "stack", onsubmit: async (e) => {
      e.preventDefault(); err.textContent = "";
      try { await api("POST", `/api/runs/${run.id}/rollback`, sharedOk && sharedOk.checked ? { note: note.value.trim(), shared_ok: true } : { note: note.value.trim() }); close(); toast("Rolled back", "Each undo ran, newest first, and is on the audit chain.", "ok", "run"); render(true); } catch (x) { err.textContent = x.status === 403 ? "Your role cannot roll back. An approver or admin can." : rollbackFailure(x); if (x.body && (x.body.results || x.body.shared)) render(true); }
    } },
      h("p", { class: "muted", style: "margin:0" }, `Runs ${plural(todo, "undo")} in reverse order. If one fails it stops there and nothing after it is touched. This is recorded under your name.`),
      // exactly what will be sent, in the order it will run: a count is not enough to agree to
      h("ol", { "data-testid": "rollback-list", style: "margin:0;padding-left:20px;font-size:13.5px" }, comps.filter((c) => c.status === "pending" || c.status === "failed").reverse().map((c) => h("li", null, h("b", null, c.undo_action), " (undoes " + c.action + " from step " + c.step_id + ")", h("pre", { class: "code", style: "max-height:120px" }, pretty(parseJ(c.input_json)))))),
      left ? h("p", { class: "warnline", style: "margin:0", "data-testid": "rollback-left" }, icon("alert"), h("span", { style: "flex:1;min-width:0;overflow-wrap:anywhere" }, left)) : null,
      shared.length ? h("div", { class: "stack", style: "gap:6px", "data-testid": "rollback-shared" },
        h("p", { class: "warnline", style: "margin:0" }, icon("alert"), h("span", { style: "flex:1;min-width:0;overflow-wrap:anywhere" }, `${plural(shared.length, "other run")} did the same thing to the same target and ${shared.length === 1 ? "has" : "have"} not been rolled back: ${shared.slice(0, 5).join(", ")}${shared.length > 5 ? ` and ${shared.length - 5} more` : ""}. Undoing it here undoes it for ${shared.length === 1 ? "that run" : "those runs"} too.`)),
        h("label", { for: "rb-shared", style: "display:flex;gap:8px;align-items:flex-start" }, sharedOk, h("span", null, "Roll back anyway, and undo it for those runs too"))) : null,
      // the server's match has limits, so "none listed" is not "no other run"
      h("p", { class: "muted", style: "margin:0;font-size:13px" }, "SANTO compares what each run's undo would release, whatever the order of a list and even if only part of it is shared. It cannot match a target named another way, or an undo keyed on an id the service gave each call: check those yourself."),
      h("div", { class: "field" }, h("label", { for: "rb-note" }, "Why? (required)"), note), err,
      h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancel"), h("button", { class: "btn danger", type: "submit" }, "Roll back"))));
  };
  return h("section", { class: "card flat stack", "data-testid": "run-compensations" },
    h("div", { class: "card-head" }, h("h2", { class: "grow" }, comps.length ? "Reversible actions" : "Changes with no undo"), todo && ended && can("approvals.decide") ? h("button", { class: "btn danger sm", type: "button", onclick: open }, "Roll back") : null),
    comps.length ? h("ul", { class: "list", style: "margin:0;padding:0;list-style:none" }, comps.map((c) => h("li", { class: "li", style: "cursor:default" },
      h("span", { class: "dot", style: "--c:var(--c-orange)" }, icon("run")),
      h("span", null, h("div", { class: "ttl" }, c.action + " → undo with " + c.undo_action), h("div", { class: "sub" }, "step " + c.step_id + (c.error ? " · " + c.error : ""))),
      statusBadge(c.status)))) : null,
    // said on the page too, so a finished rollback is never read as "everything is back"
    noUndo ? h("p", { class: "warnline", style: "margin:0", "data-testid": "run-no-undo" }, icon("alert"), h("span", { style: "flex:1;min-width:0;overflow-wrap:anywhere" }, noUndo)) : null);
}
