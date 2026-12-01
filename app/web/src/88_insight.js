// ===== AI insight surfaces: approval rationale, second reading, retro-hunt scope, replay, case brief, tuning suggestions =====
// Everything here appears on its own where the work already is (no setup), is read-only, and is rendered as text. Model and
// event text is untrusted: it never becomes HTML or a link target.

// The server writes these texts markdown-inert (backslash escapes) for pasting. On screen they are plain text nodes.
const unescapeMd = (s) => String(s || "").replace(/\\([\\`*_[\]<>|#!])/g, "$1");
// The brief's own heading marks are for pasting too. Only a mark at the start of a line goes, before the escapes are
// read: event text that begins a line with "#" arrives as "\#" and keeps it.
const briefOnScreen = (markdown) => unescapeMd(String(markdown || "").replace(/^#{1,6} /gm, ""));

// The server's explanation ends with what to check, and a long one scrolls inside its box: those lines are lifted out so
// they are read before the buttons. Every value in the text is one line, so event or model text cannot make this heading.
function splitCautions(text) {
  const lines = String(text || "").split("\n"), at = lines.indexOf("Check before approving:");
  if (at < 0) return { body: lines.join("\n"), cautions: [] };
  let end = at + 1;
  while (end < lines.length && lines[end].startsWith("- ")) end++;
  return { body: lines.slice(0, at).concat(lines.slice(end)).join("\n"), cautions: lines.slice(at + 1, end).map((l) => l.slice(2)) };
}

// Calls in the preview whose text the engine has already cut to a service's length limit. Said outside the folded list,
// before the buttons: a person must know it before approving. Calls alike in step, action and fields are counted, not repeated.
function previewCuts(a) {
  const p = parseJ(a.preview_json), seen = new Map();
  for (const i of p && Array.isArray(p.items) ? p.items : []) {
    if (!i || !Array.isArray(i.clipped) || !i.clipped.length) continue;
    const what = `${i.clipped.map(String).join(", ")} (${String(i.action)}, step ${String(i.step)})`;
    seen.set(what, (seen.get(what) || 0) + 1);
  }
  return [...seen].map(([what, n]) => (n > 1 ? `${what}, ${n} requests` : what));
}
function previewCutLine(list) {
  if (!list.length) return "";
  const shown = list.slice(0, 5), more = list.length - shown.length;
  return `Cut to fit the service's length limit: ${shown.join("; ")}${more ? `; and ${more} more` : ""}. If you approve, the cut text is what is sent: it ends with "…" and the rest is left out. "Exactly what approving covers" shows it.`;
}

// What the approver is really approving: the previewed requests (secrets already masked by the server) and, for agent
// proposals, the reason and evidence behind them. A preview that cannot be read just shows nothing extra.
function approvalWhy(a) {
  const p = parseJ(a.preview_json);
  if (!p || typeof p !== "object") return null;
  const items = Array.isArray(p.items) ? p.items : [], why = Array.isArray(p.rationale) ? p.rationale : [];
  if (!items.length && !why.length) return null;
  return h("div", { class: "stack", style: "gap:8px" },
    why.map((r) => { const said = splitCautions(r.text); return h("section", { class: "untrusted", "data-testid": "rationale" },
      h("div", { class: "ub" }, icon("ai"), `Why the AI proposes ${r.tool} · untrusted`),
      r.as_proposed ? null : h("div", { class: "warnline", style: "border-radius:0" }, icon("alert"), "No request below matches this proposal exactly. Approving covers the requests listed, not this proposal."),
      said.cautions.length ? h("div", { class: "warnline", style: "border-radius:0", "data-testid": "rationale-cautions" }, icon("alert"), h("div", { style: "flex:1;min-width:0;overflow-wrap:anywhere" },
        h("b", null, "Check before approving"), h("ul", { style: "margin:4px 0 0;padding-left:18px" }, said.cautions.map((c) => h("li", null, unescapeMd(c)))))) : null,
      h("pre", { class: "code", style: "max-height:260px;white-space:pre-wrap;overflow-wrap:anywhere", tabindex: "0", "aria-label": `The AI's explanation for ${r.tool}` }, unescapeMd(said.body))); }),
    items.length ? h("details", { class: "io", "data-testid": "preview-requests" }, h("summary", null, `Exactly what approving covers (${plural(items.length, "request")})`),
      h("ul", { style: "margin:8px 0 0;padding:0;list-style:none;display:grid;gap:8px" }, items.map((i) => h("li", null,
        h("b", { class: "mono", style: "font-size:12.5px;overflow-wrap:anywhere" }, i.action || `${i.method || ""} ${i.url || i.type || ""}`.trim()),
        h("span", { class: "muted", style: "display:block;font-size:12px" }, [`step ${i.step}`, i.secrets && i.secrets.length ? "uses secret " + i.secrets.join(", ") + " (value never shown)" : "", Array.isArray(i.clipped) && i.clipped.length ? "cut to fit: " + i.clipped.join(", ") : "", typeof i.body_preview === "string" ? "body below, secrets masked; a different body is not sent on this approval" : i.type === "http" && i.body_sha256 ? "body not shown here: it is fingerprinted, and a different body is not sent on this approval" : ""].filter(Boolean).join(" · ")),
        i.input !== undefined ? h("pre", { class: "code", style: "max-height:160px" }, pretty(i.input)) : null,
        typeof i.body_preview === "string" ? h("pre", { class: "code", "data-testid": "preview-body", "aria-label": "Request body, secrets masked", style: "max-height:220px;white-space:pre-wrap;overflow-wrap:anywhere" }, i.body_preview) : null))),
      p.complete === false ? h("p", { class: "muted", style: "margin:8px 0 0;font-size:12.5px" }, `The preview stops at step ${p.stopped_at || "?"}: what comes after it is decided later, and this approval does not cover a request that changes.`) : null) : null);
}

// The plain "ask AI" step has a floor too: where the fixed rules read an event clearly higher, the engine RAISES the severity
// in the step's JSON (never lowers it), escalates a "benign" verdict, and keeps the model's own words beside it. The JSON
// shown as "what the AI said" is then not what it said, so say that wherever it is shown.
// Two records share the name "floor". A plain ai step's carries the model's own word (model_severity) because the engine
// changed the answer. An agent step's is only the rules' own reading beside the agent's: nothing in the answer was changed,
// so nothing may be said to have been, and with no disagreement there is nothing to say.
function floorLines(f) {
  // severity_known false: the model sent no rating the rules know, so a model_severity beside it is only what they compared
  // against and is never quoted as the model's. `severity` is then the rules' own word if they set one, else what was sent.
  const unrated = f.severity_known === false;
  if (!unrated && typeof f.model_severity !== "string") return (f.disagreements || []).length ? [`The fixed rules read this event as "${f.verdict}", severity "${f.severity}", and disagree with the AI. The AI's answer is shown as it gave it.`] : [];
  const raised = unrated ? ["medium", "high", "critical"].includes(f.severity) : String(f.severity).toLowerCase() !== String(f.model_severity).toLowerCase();
  const out = [unrated ? (raised ? `The model gave no severity the fixed rules know. They set it to "${f.severity}": the severity in the answer shown is theirs, and later steps see it.` : "The model gave no severity the fixed rules know, and they disagree with its answer. They changed no severity.")
    : raised ? `The model said severity "${f.model_severity}". The fixed rules raised it to "${f.severity}": the severity in the answer shown is the raised one, and later steps see it.` : `The model's severity "${f.model_severity}" was left as it said it, but the rules disagree.`];
  if (f.model_verdict !== undefined) out.push(f.verdict_kept ? `The model's verdict "${f.model_verdict}" is still in the answer, because this step's allowed verdicts have no word to escalate to. The rules do not accept it.` : `The model called it "${f.model_verdict}". The fixed rules do not accept that: the verdict in the answer shown was changed by the rules, and later steps see the changed one.`);
  return out;
}
// Everything a step's output has to say: its own floor, or, for a loop around an AI step, one per item that has one.
const FLOOR_ITEMS_SHOWN = 10;
function floorReport(out) {
  const entries = Array.isArray(out && out.items) ? out.items.map((it, i) => [`Item ${i + 1}: `, it && it.floor]) : [["", out && out.floor]];
  const said = entries.filter(([, f]) => f && typeof f === "object").map(([label, f]) => ({ label, f, lines: floorLines(f) })).filter((e) => e.lines.length);
  const shown = said.slice(0, FLOOR_ITEMS_SHOWN);
  const lines = shown.flatMap((e) => [...e.lines.map((line) => e.label + line), ...((e.f.disagreements || []).length ? [e.label + e.f.disagreements.join("; ")] : [])]);
  if (said.length > shown.length) lines.push(`The rules also disagree about ${said.length - shown.length} more items. Read each one before relying on the loop's answers.`);
  return { lines, rules: [...new Set(said.flatMap((e) => e.f.rules || []))] };
}
function floorNote(out) {
  const { lines, rules } = floorReport(out);
  if (!lines.length) return null;
  return h("div", { class: "warnline", "data-testid": "floor-note", style: "flex-direction:column;align-items:flex-start;gap:4px" },
    h("b", null, "Second reading (fixed rules, no AI)"),
    lines.map((line) => h("span", { style: "overflow-wrap:anywhere" }, line)),
    rules.length ? h("span", { class: "mono", style: "font-size:12px;overflow-wrap:anywhere" }, "rules: " + rules.join(", ")) : null);
}

// AI-10: the deterministic rules disagree with the model. Always visible, never folded away.
function secondReading(rep) {
  const s = rep.second_reading;
  if (!s) return null;
  return h("div", { class: "warnline", "data-testid": "second-reading", style: "flex-direction:column;align-items:flex-start;gap:4px" },
    h("b", null, `Second reading (fixed rules, no AI): ${String(s.verdict).toUpperCase()} / ${s.severity}`),
    h("span", null, (s.disagreements || []).join("; ")),
    s.rules && s.rules.length ? h("span", { class: "mono", style: "font-size:12px" }, "rules: " + s.rules.join(", ")) : null);
}
function nextChecksBlock(rep) {
  const n = rep.next_checks || [];
  if (!n.length) return null;
  return h("details", { class: "io", "data-testid": "next-checks" }, h("summary", null, "What to check next"),
    n.map((x) => h("div", { style: "margin-top:8px" }, h("b", null, x.tactic.replace(/-/g, " ")), h("span", { class: "muted", style: "display:block;font-size:13px" }, x.guide.meaning),
      h("ul", { style: "margin:4px 0;padding-left:18px;font-size:13.5px" }, x.guide.check.map((c) => h("li", null, c))),
      h("span", { class: "muted", style: "display:block;font-size:12.5px" }, "Often harmless when: " + x.guide.false_positives.join("; ")))));
}

// AI-18: rebuild the agent's decisions from its own record, with no model and no tool calls.
function replayButton(run, stepId) {
  if (!can("runs.replay")) return null;
  const out = h("span", { role: "status", style: "font-size:13px;overflow-wrap:anywhere" });
  const btn = h("button", { class: "btn sm", type: "button", "data-testid": "replay-step", onclick: async () => {
    btn.disabled = true; out.textContent = "Replaying…";
    try {
      const r = await api("POST", `/api/runs/${run.id}/steps/${stepId}/replay`);
      out.textContent = r.identical ? "Identical: the recorded decisions follow from the recorded answers." : "Differs: " + r.diffs.slice(0, 3).join("; ");
    } catch (e) { out.textContent = e.status === 422 ? "This record cannot be replayed: " + ((e.body && e.body.detail) || "no transcript") : e.message; }
    btn.disabled = false;
  } }, icon("replay"), "Check the record by replaying it");
  return h("div", { class: "row", style: "gap:10px;margin-top:8px" }, btn, out);
}

// AI-16: where else did this alert's indicators show up. Runs by itself when the investigation calls the alert bad.
function scopePanel(run, rep) {
  if (!can("cases.write") || !run.event_id || !(rep.verdict === "malicious" || rep.verdict === "suspicious")) return null;
  const box = h("section", { class: "stack", style: "gap:6px;margin-top:10px", "data-testid": "scope" }, h("div", { class: "lab" }, "Scope: where else these indicators appeared"), h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Searching the local event store…"));
  api("GET", `/api/events/${run.event_id}/hunt`).then((r) => {
    const hits = r.hits.filter((x) => !x.common);
    // add() skips null; replaceChildren would print the word "null"
    box.replaceChildren(box.firstChild); add(box, [
      h("p", { style: "margin:0;font-size:13.5px" }, r.summary + (r.truncated ? " The search hit its limit, so the real number may be higher." : "")),
      hits.length ? h("ul", { style: "margin:0;padding:0;list-style:none;display:grid;gap:6px" }, hits.slice(0, 8).map((x) => h("li", { class: "row", style: "gap:6px" },
        h("span", { class: "mono", style: "font-size:12.5px;overflow-wrap:anywhere;min-width:0" }, x.indicator), h("span", { class: "b" }, `${x.kind} · seen ${x.prior_sightings} more`),
        x.events.slice(0, 5).map((id) => h("button", { type: "button", class: "b mono cite", title: "Open event " + id, onclick: () => openEvent(id) }, short(id, 8)))))) : null,
      r.common.length ? h("p", { class: "muted", style: "margin:0;font-size:12.5px;overflow-wrap:anywhere" }, "Left out because they are in most events: " + r.common.join(", ")) : null]);
  }).catch((e) => { // a panel that vanishes reads as "nothing else found": always say the search did not happen
    box.replaceChildren(box.firstChild); add(box, h("p", { class: "warnline", style: "margin:0" }, icon("alert"),
      e.status === 422 ? "Not searched: this alert is too large to sweep from the console, so its scope is unknown." : "Not searched: " + (e.message || "the search failed") + ". The scope is unknown."));
  });
  return box;
}

// AI-17: the handover brief, built from the case record with no model.
async function openBrief(caseId) {
  try {
    const b = await api("GET", `/api/cases/${caseId}/brief`);
    modal("Handover brief", h("div", { class: "stack" },
      h("pre", { class: "code", "data-testid": "brief", style: "max-height:55vh;white-space:pre-wrap;overflow-wrap:anywhere" }, briefOnScreen(b.markdown)),
      h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn primary", type: "button", onclick: () => copyText(b.markdown, "Brief copied as Markdown") }, icon("copy"), "Copy as Markdown"))), { wide: true });
  } catch (e) { fail(e); }
}

// APP-2: every stored event has an answer with nothing built: the server's offline rules read it when it is opened (no model,
// nothing leaves, nothing is written). Opening a case from it is a person's press. No verdict is ever drawn as "safe".
const ANSWER_TONE = { malicious: "bad", suspicious: "warn", unknown: "warn", benign: "" };
// The event's case: its id, null when it has none, undefined when that could not be established (never read as "none").
function caseOfEvent(rows, eventId) {
  if (!Array.isArray(rows)) return undefined;
  const mine = rows.find((c) => c.event_id === eventId && c.status !== "merged");
  return mine ? mine.id : rows.length >= 500 ? undefined : null;
}
// What this event can give you, in the page's five words. It only offers what exists, and says what each other one needs.
function actionState(runs) {
  const waiting = runs.filter((r) => r.status === "waiting_approval").length;
  const marked = runs.filter((r) => r.unconfirmed === true), unsure = marked.filter((r) => !r.checked_by).length, seen = marked.length - unsure;
  const doubt = [unsure ? `In ${plural(unsure, "run")}, a reply did not confirm a change: check in the other system whether it happened.` : "",
    seen ? `In ${plural(seen, "run")}, a reply did not confirm a change, and a person recorded that they checked the other system.` : ""].filter(Boolean).join(" ");
  if (waiting) return { state: "waiting", text: [`${plural(waiting, "run")} waiting for a person to approve before acting.`, doubt].filter(Boolean).join(" ") };
  if (unsure) return { state: "check", text: `${plural(runs.length, "run")} started. ${doubt}` };
  if (runs.length) return { state: "ran", text: [`${plural(runs.length, "run")} started. What each one did is on its page, listed below.`, doubt].filter(Boolean).join(" ") };
  return { state: "none", text: "None proposed and none taken. An action needs a workflow that you switch on; anything built on an AI answer waits for your approval first." };
}
function outputsBlock(eventId, a, close, ctx) {
  const box = h("div", { class: "stack", style: "gap:8px", "data-testid": "outputs" });
  let caseId = ctx.caseId, said = "";
  const row = (key, name, badge, tone, text, ...controls) => h("li", { "data-output": key },
    h("span", null, h("b", { style: "display:block" }, name, " ", h("span", { class: "b " + tone }, badge)), h("span", { class: "muted", style: "font-size:13px" }, text)),
    controls.some(Boolean) ? h("span", { class: "row", style: "gap:8px" }, controls) : null);
  const draw = () => {
    const status = h("p", { role: "status", style: "margin:0;font-size:13.5px", "data-testid": "answer-case-status" }, said);
    const open = !caseId && can("cases.write") ? h("button", { class: "btn primary", type: "button", "data-testid": "answer-open-case", onclick: async () => {
      open.disabled = true;
      try {
        const r = await api("POST", "/api/cases", { event_id: eventId });
        caseId = r.case_id;
        said = r.created ? "Case opened, with this briefing as its first note." : "This event already has a case; no second one was opened.";
        draw();
      } catch (e) { open.disabled = false; fail(e); }
    } }, icon("case"), "Open a case") : null;
    const act = actionState(ctx.runs || []);
    box.replaceChildren(h("h3", { style: "margin:0;font-size:15px" }, "Choose the output"), h("ul", { class: "light-samples" },
      row("verdict", "Verdict", "ready", "ok", `Above: ${a.verdict}, severity ${a.severity}. From fixed offline rules.`),
      row("briefing", "Briefing", "ready", "ok", "The plain-language write-up of this event.", h("button", { class: "btn sm", type: "button", "aria-label": "Copy this event's briefing", onclick: () => copyText(a.briefing, "Briefing copied") }, icon("copy"), "Copy")),
      caseId ? row("case", "Case", "opened", "info", "This event has a case.", h("button", { class: "btn sm", type: "button", onclick: () => { close(); go("cases", caseId); } }, icon("case"), "Open the case"))
        : row("case", "Case", caseId === null ? "one press" : "not checked", caseId === null ? "" : "warn",
          (caseId === null ? "" : "Whether this event already has a case could not be checked. Opening one never makes a second. ") + (open ? "Opens with this briefing as its first note." : "Your role cannot open one."), open),
      caseId ? row("report", "Report", "ready", "ok", "The case's handover report, written from its record with no model.", h("button", { class: "btn sm", type: "button", "aria-label": "Read the report for this event's case", onclick: () => openBrief(caseId) }, icon("log"), "Read the report"))
        : row("report", "Report", "needs a case", "", "A report is written from a case record."),
      row("action", "Action", act.state === "waiting" ? "your call" : act.state === "check" ? "not confirmed" : act.state === "ran" ? "see runs" : "needs a workflow", act.state === "waiting" || act.state === "check" ? "warn" : "", act.text,
        act.state === "waiting" ? h("button", { class: "btn sm", type: "button", onclick: () => { close(); go("approvals"); } }, icon("approve"), "Go to approvals")
          : act.state === "none" && can("workflows.write") ? h("button", { class: "btn sm", type: "button", onclick: () => { close(); go("power"); } }, icon("ai"), "Describe one to POWER") : null)), status);
  };
  draw();
  return box;
}
function answerCard(eventId, a, close, ctx) {
  if (!a) return null; // a server without this field: say nothing rather than guess
  return h("section", { class: "card flat stack", "data-testid": "answer", "aria-label": "Answer", style: "gap:8px" },
    h("div", { class: "row", style: "gap:8px" }, h("b", { style: "flex:1" }, "Answer"), h("span", { class: "b " + (ANSWER_TONE[a.verdict] ?? "warn") }, a.verdict), h("span", { class: "b" }, "severity " + a.severity), h("span", { class: "muted", style: "font-size:12.5px" }, "confidence " + Number(a.confidence).toFixed(2))),
    h("p", { style: "margin:0;font-weight:700;overflow-wrap:anywhere" }, a.headline),
    a.complete ? null : h("p", { class: "warnline", style: "margin:0" }, icon("alert"), "Not all of this event was read, so treat the answer as partial. The reason is listed below."),
    a.why.length ? h("ul", { style: "margin:0;padding-left:18px;font-size:13.5px;overflow-wrap:anywhere" }, a.why.map((w) => h("li", null, w)))
      : h("p", { class: "muted", style: "margin:0;font-size:13.5px" }, "No known pattern matched. That does not make it safe."),
    // the answer lists each tactic's checks flat; the shared block takes the report's shape
    nextChecksBlock({ next_checks: (a.next_checks || []).map((n) => ({ tactic: n.tactic, guide: { meaning: "", check: n.check, false_positives: n.false_positives } })) }),
    h("details", { class: "io" }, h("summary", null, "Briefing"), h("pre", { class: "code", "data-testid": "answer-briefing", style: "white-space:pre-wrap;overflow-wrap:anywhere" }, a.briefing),
      h("button", { class: "btn sm", type: "button", onclick: () => copyText(a.briefing, "Briefing copied") }, icon("copy"), "Copy")),
    h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "Read by fixed offline rules, not a model. Nothing left this server and nothing was changed."),
    outputsBlock(eventId, a, close, ctx));
}

// AI-11: patterns the analyst keeps judging harmless. Suggestions only; nothing is suppressed by this card or the server.
function noiseCard(list) {
  if (!list) return null; // the role cannot read it, or the server does not offer it
  return h("section", { class: "card flat stack", "data-testid": "noise", "aria-labelledby": "noise-h" },
    h("h2", { id: "noise-h" }, "Tuning suggestions"),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Patterns judged harmless every time in the last 14 days, with no escalation and no rejected approval. Nothing is muted: you decide after reading the sample runs."),
    list.length ? h("ul", { style: "margin:0;padding:0;list-style:none;display:grid;gap:12px" }, list.map((s) => h("li", null,
      h("b", null, wfName(s.workflow_id)), " ", h("span", { class: "muted" }, "from " + hookName(s.hook_id)),
      h("span", { style: "display:block;font-size:13.5px" }, `${plural(s.runs, "run")}, average confidence ${s.mean_confidence}${s.rules.length ? ", rules " + s.rules.join(", ") : ", no rule fired"}. Consider a trigger condition or a dedup window.`),
      h("span", { class: "row", style: "gap:6px;margin-top:4px" }, s.sample_runs.map((id) => h("a", { class: "b mono", href: "#/runs/" + encodeURIComponent(id) }, short(id, 10)))))))
      : h("p", { class: "muted", style: "margin:0" }, "Nothing to tune: no pattern has been harmless often enough to suggest."));
}
