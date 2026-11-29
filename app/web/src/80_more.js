// ===== Cases, Library, Learn, Audit chain, Settings =====

// ---------- cases ----------
// SLA text for the queue: always words plus the icon, never colour alone. `ms` is time left (negative = past due).
function slaText(ms) {
  const m = Math.round(Math.abs(ms) / 60_000), t = m >= 120 ? Math.round(m / 60) + " h" : m >= 60 ? Math.floor(m / 60) + " h " + (m % 60) + " min" : Math.max(1, m) + " min";
  return ms <= 0 ? "Breached " + t + " ago" : t + " left";
}
const SLA_TONE = { breached: "bad", at_risk: "warn", ok: "" };
const SLA_LABEL = { breached: "Breached", at_risk: "At risk", ok: "On track" };
function escalateModal(c, done) {
  const reason = h("textarea", { class: "input", id: "esc-reason", required: true, maxlength: "500", "aria-label": "Why are you escalating?" });
  const to = h("input", { class: "input", id: "esc-to", placeholder: "optional: hand off to…" });
  let close;
  const err = h("p", { role: "alert", style: "margin:0;min-height:1.2em;color:var(--bad);font-size:13px" });
  close = modal("Escalate “" + c.title + "”", h("form", { class: "stack", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    try { await api("POST", `/api/cases/${c.id}/escalate`, { to: to.value.trim() || null, reason: reason.value.trim() }); close(); toast("Escalated", `Severity raised and the SLA tightened. ${S.me ? S.me.name : "You"} is on the record.`, "ok", "bolt"); done(); } catch (x) { err.textContent = x.message; }
  } },
    h("p", { class: "muted", style: "margin:0" }, `Raises severity from ${c.severity} by one step and tightens the SLA clock. A person does this, never automation; it lands on the case timeline and the audit chain.`),
    h("div", { class: "field" }, h("label", { for: "esc-reason" }, "Why? (required)"), reason),
    h("div", { class: "field" }, h("label", { for: "esc-to" }, "Hand off to"), to),
    err, h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancel"), h("button", { class: "btn primary", type: "submit" }, icon("bolt"), "Escalate"))));
}
// Workload per person, in plain numbers, alphabetical on purpose: a view for sharing the load, never a ranking or a score.
function workloadStrip(q) {
  const by = new Map(); q.forEach((c) => by.set(c.assignee || "Unassigned", (by.get(c.assignee || "Unassigned") || 0) + 1));
  const names = [...by.keys()].sort((a, b) => a === "Unassigned" ? -1 : b === "Unassigned" ? 1 : a.localeCompare(b));
  const heavy = [...by].filter(([k, n]) => k !== "Unassigned" && n >= 8);
  return h("section", { class: "stack", style: "gap:6px", "data-workload": "" }, h("div", { class: "lab" }, "Who is carrying what"),
    h("div", { class: "chips" }, names.map((k) => h("span", { class: "b" }, `${k}: ${by.get(k)}`))),
    heavy.length ? h("p", { class: "muted", style: "margin:0;font-size:13px", role: "status" }, `${heavy.map(([k]) => k).join(", ")} ${heavy.length > 1 ? "are" : "is"} carrying a lot. Consider sharing some of it.`) : null);
}
// On-call handoff note (SANTO-EXP-4): one shared plain-text note for whoever is next. Written and read by named people only
// (the server refuses api and bootstrap tokens), always rendered as text. No tracking, no read receipts, no score.
function handoffCard(note, human) {
  const ta = h("textarea", { class: "input", id: "handoff-text", maxlength: "4000", rows: "4", placeholder: "What should the next person know? Open worries, things you are waiting on, what can safely be ignored.", "aria-label": "Handoff note for the next on-call person", disabled: human ? null : "" });
  ta.value = note.text || "";
  const err = h("p", { role: "alert", style: "margin:0;min-height:1.2em;color:var(--bad);font-size:13px" });
  const meta = h("span", { class: "muted", style: "font-size:12.5px", id: "handoff-meta" }, note.at ? `Last written by ${note.by} ${ago(note.at)}.` : "Nothing written yet.");
  return h("section", { class: "card flat stack", "data-handoff": "" }, h("h2", { style: "margin:0;font-size:15px" }, "Handoff note"),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "A few kind words for whoever picks this up next. Leave the watch lighter than you found it."),
    ta,
    h("div", { class: "row" }, human ? h("button", { class: "btn", type: "button", id: "handoff-save", onclick: async () => {
      err.textContent = "";
      try { const n = await api("PUT", "/api/handoff", { text: ta.value }); meta.textContent = `Saved by ${n.by} just now.`; toast("Handoff saved", "The next person will see it here.", "ok", "case"); } catch (x) { err.textContent = x.message || String(x); }
    } }, "Save note") : null, meta), err);
}
function queueList(q) {
  const human = can("cases.write") && S.me && !S.me.bootstrap;
  return h("div", { class: "list", "data-queue": "" }, q.map((c) => h("div", { class: "li", "data-case": c.id, style: "cursor:pointer", onclick: (e) => { if (!e.target.closest("button")) openCase(c); } },
    h("button", { class: "linkbtn", type: "button", style: "text-align:left;display:contents", onclick: () => openCase(c) },
      h("span", { class: "dot", style: `--c:${c.sla_state === "breached" ? "var(--bad)" : c.sla_state === "at_risk" ? "var(--c-orange)" : "var(--c-blue)"}` }, icon("clock")),
      h("span", null, h("div", { class: "ttl" }, c.title), h("div", { class: "sub" }, `${c.assignee ? "Assigned to " + c.assignee : "Unassigned"} · opened ${ago(c.created_at)}${c.escalations ? " · escalated ×" + c.escalations : ""}`))),
    h("span", { class: "row", style: "gap:6px" }, h("span", { class: "b sev-" + c.severity }, c.severity),
      c.sla_remaining_ms === null ? h("span", { class: "b" }, "No SLA") : h("span", { class: "b " + SLA_TONE[c.sla_state], title: "SLA due " + fmtTime(Date.now() + c.sla_remaining_ms) }, icon("clock"), SLA_LABEL[c.sla_state] + " · " + slaText(c.sla_remaining_ms)),
      human ? h("button", { class: "btn sm", type: "button", onclick: () => escalateModal(c, () => render(true)) }, "Escalate", h("span", { class: "sr-only" }, " " + c.title)) : null))));
}
ROUTES.cases = {
  title: "Cases", live: true,
  async render(arg, soft) {
    await refreshCounts();
    const f = store.get("cases.filter", "queue");
    const who = store.get("cases.who", "any");
    const all = f === "queue" ? [] : await api("GET", "/api/cases?limit=500");
    const humanSess = can("cases.write") && S.me && !S.me.bootstrap;
    const note = f === "queue" && humanSess ? await api("GET", "/api/handoff").catch(() => null) : null;
    const queue = f === "queue" ? await api("GET", "/api/cases/queue?assignee=" + encodeURIComponent(who === "me" && S.me && !S.me.bootstrap ? S.me.name : who === "me" ? "any" : who)) : [];
    const rows = f === "all" ? all : all.filter((c) => c.status === f);
    // a link to one case opens that case even when this tab's filter does not list it (resolved, or someone else's)
    if (arg && !soft) {
      const c = (f === "queue" ? queue : all).find((x) => x.id === arg);
      if (c) setTimeout(() => openCase(c), 0);
      else if (/^case_[a-f0-9]+$/.test(arg)) api("GET", "/api/cases/" + arg).then(openCase).catch(fail);
    }
    const sevOrder = { critical: 0, high: 1, medium: 2, low: 3 };
    const sel = h("select", { class: "input", id: "q-who", style: "width:auto", "aria-label": "Show cases for", onchange: () => { store.set("cases.who", sel.value); render(true); } },
      [["any", "Everyone"], ["none", "Unassigned"], ["me", "Mine"]].map(([v, l]) => h("option", { value: v, selected: who === v ? "" : null }, l)));
    const counts = { breached: 0, at_risk: 0, ok: 0 }; queue.forEach((c) => counts[c.sla_state]++);
    return h("div", null,
      pageHead("Cases", "Incidents your workflows opened, with the event and the run that produced them.",
        f === "queue" ? sel : null,
        h("div", { class: "chips", role: "group", "aria-label": "Filter" }, [["queue", "Queue"], ["open", "Open"], ["all", "All"]].map(([v, l]) => h("button", { type: "button", class: "chip", "aria-pressed": f === v ? "true" : "false", onclick: () => { store.set("cases.filter", v); render(true); } }, l)))),
      f === "queue" ? h("div", { class: "board stack" },
        queue.length ? h("p", { class: "muted", style: "margin:0;font-size:13px", role: "status" }, `${plural(queue.length, "case")} waiting: ${counts.breached} breached, ${counts.at_risk} at risk, ${counts.ok} on track. Most urgent first.`) : null,
        queue.length ? workloadStrip(queue) : null,
        note ? handoffCard(note, true) : null,
        queue.length ? queueList(queue) : empty("case", "The queue is clear", "Nothing open for this view. A calm queue is a good day.", h("button", { class: "btn", type: "button", onclick: () => { store.set("cases.who", "any"); store.set("cases.filter", "all"); render(true); } }, "See all cases")))
      : h("div", { class: "board" }, rows.length ? h("div", { class: "list" }, rows.sort((a, b) => (sevOrder[a.severity] - sevOrder[b.severity]) || b.created_at - a.created_at).map((c) =>
        h("button", { class: "li", type: "button", onclick: () => openCase(c) },
          h("span", { class: "dot", style: `--c:${c.severity === "critical" || c.severity === "high" ? "var(--bad)" : c.severity === "medium" ? "var(--c-orange)" : "var(--c-blue)"}` }, icon("case")),
          h("span", null, h("div", { class: "ttl" }, c.title), h("div", { class: "sub" }, `${ago(c.created_at)} · ${JSON.parse(c.tags_json || "[]").join(", ") || "no tags"}`)),
          h("span", { class: "row", style: "gap:6px" }, h("span", { class: "b sev-" + c.severity }, c.severity), statusBadge(c.status)))))
        : empty("case", f === "open" ? "No open cases" : "No cases yet", "Add an \"Open a case\" step to a workflow. Cases link back to the event and the run that created them.", h("a", { class: "btn", href: "#/library" }, "Browse templates"))));
  },
};
// Case drawer: status, assignee, comments and the case timeline (CORE-5 /api/cases/:id). Falls back to the list row.
const CASE_STATUS = ["open", "triage", "in_progress", "resolved", "closed"];
function timelineText(t) {
  const d = t.data || {};
  switch (t.kind) {
    case "created": return "Case opened" + (d.severity ? ` (${d.severity})` : "");
    case "status": return `Status ${d.from ? d.from + " → " : ""}${d.to || d.status || ""}${d.note ? ": " + d.note : ""}`;
    case "assigned": return d.to ? `Assigned to ${d.to}` : "Unassigned";
    case "comment": return String(d.text || "");
    case "evidence": return `Evidence attached: event ${d.event || ""}${d.sha256 ? " (sha256 " + String(d.sha256).slice(0, 12) + "…)" : ""}`;
    case "linked": case "link": return `Linked to ${d.case || d.ref || "another case"}`;
    case "merged": return `Merged into ${d.into}`;
    case "absorbed": return `Absorbed case ${d.from}`;
    case "sla_breached": return "SLA breached";
    case "rerun_joined": return `A failed run was started again, and the new run joined this case instead of opening a second one.${d.raised_to ? ` Severity raised to ${d.raised_to}.` : ""} Joining does not show that anything was done.`;
    case "run_failed": return `A run did not finish. Do not assume anything it was going to do has happened.${d.error ? "\nWhy: " + d.error : ""}`;
    default: return t.kind + (Object.keys(d).length ? " " + JSON.stringify(d) : "");
  }
}
// The runs on this case that did not finish, oldest first. Someone reading only the case must not take a containment that
// never happened for one that did, so it is said at the top as well as in its place on the timeline.
const failedRuns = (c) => [...new Set((c.timeline || []).filter((t) => t.kind === "run_failed").map((t) => (t.data || {}).run).filter(Boolean))];
const failedRunsText = (n) => `${n === 1 ? "A run" : n + " runs"} on this case did not finish. Do not assume anything ${n === 1 ? "it was" : "they were"} going to do has happened.`;
// Someone may have run it again since. The warning stands (a rerun that is marked succeeded does not show that what this
// case needed was done), and this adds what became of it. A rerun of a rerun is followed to the newest one.
function newestRerun(letters, run) {
  const next = new Map((letters || []).filter((x) => x.requeued_run).map((x) => [x.run_id, x.requeued_run]));
  let at = run;
  for (let i = 0; i < 20 && next.has(at); i++) at = next.get(at);
  return at === run ? null : at;
}
function rerunText(status, only) {
  const how = status === "succeeded" ? "and the new run is marked succeeded. Read it before treating this case as handled."
    : status === "failed" ? "and the new run failed too."
    : status === "rejected" ? "and a person rejected the new run."
    : status === "waiting_approval" ? "and the new run is waiting for approval."
    : "and the new run has not finished.";
  return `${only ? "It" : "The latest one"} was started again, ${how}`;
}
async function sayRerun(slot, run, only, close) {
  try {
    const again = newestRerun(await api("GET", "/api/dead-letters?limit=500"), run);
    if (!again) return;
    const now = await api("GET", "/api/runs/" + encodeURIComponent(again));
    add(slot, [". " + rerunText(now.status, only) + " ", h("a", { href: "#/runs/" + encodeURIComponent(again), onclick: () => close() }, "Open the new run")]);
  } catch { /* not read: the warning above stands by itself */ }
}
function failedRunsBanner(c, close) {
  const runs = failedRuns(c);
  if (!runs.length) return null;
  const last = runs[runs.length - 1];
  const slot = h("span", { "data-testid": "case-rerun" });
  sayRerun(slot, last, runs.length === 1, close);
  return h("div", { class: "warnline", role: "note", "data-testid": "case-run-failed" }, icon("alert"),
    h("span", { style: "flex:1" }, failedRunsText(runs.length) + " ",
      h("a", { href: "#/runs/" + encodeURIComponent(last), onclick: () => close() }, runs.length === 1 ? "Open that run" : "Open the latest one"), slot));
}
function slaBadge(c) {
  if (!c.sla_due_at || ["resolved", "closed", "merged"].includes(c.status)) return null;
  const left = c.sla_due_at - Date.now();
  if (c.sla_breached_at || left < 0) return h("span", { class: "b bad", title: "SLA due " + fmtTime(c.sla_due_at) }, icon("clock"), "SLA breached");
  const hrs = left / 3_600_000;
  return h("span", { class: "b " + (hrs < 1 ? "warn" : ""), title: "SLA due " + fmtTime(c.sla_due_at) }, icon("clock"), "SLA " + (hrs < 1 ? Math.max(1, Math.round(left / 60_000)) + " min" : Math.round(hrs) + " h") + " left");
}
// Evidence, links, merge: each is a POST that lands on the case timeline and the audit chain.
function caseActions(c, others, refreshCase) {
  const ev = h("input", { class: "input mono", id: "case-ev", placeholder: "evt_…", "aria-label": "Event id to attach as evidence" });
  const pick = (id, label) => h("select", { class: "input", id, "aria-label": label }, h("option", { value: "" }, "Pick a case…"), others.map((o) => h("option", { value: o.id }, `${o.title} (${o.severity}, ${o.status})`)));
  const ln = pick("case-link", "Case to link"), mg = pick("case-merge", "Case to merge into");
  return h("details", { class: "io" }, h("summary", null, "Evidence, links and merge"),
    h("div", { class: "stack", style: "margin-top:10px" },
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Attach an event as evidence (stored by its SHA-256)"), h("div", { class: "row", style: "flex-wrap:nowrap" }, ev,
        h("button", { class: "btn sm", type: "button", onclick: () => { if (ev.value.trim()) refreshCase(api("POST", `/api/cases/${c.id}/evidence`, { event_id: ev.value.trim() })); } }, "Attach"))),
      others.length ? h("div", { class: "field" }, h("span", { class: "lbl" }, "Link to a related case"), h("div", { class: "row", style: "flex-wrap:nowrap" }, ln,
        h("button", { class: "btn sm", type: "button", onclick: () => { if (ln.value) refreshCase(api("POST", `/api/cases/${c.id}/links`, { case: ln.value })); } }, "Link"))) : null,
      others.length ? h("div", { class: "field" }, h("span", { class: "lbl" }, "Merge this case into another (duplicates)"), h("div", { class: "row", style: "flex-wrap:nowrap" }, mg,
        h("button", { class: "btn sm danger", type: "button", onclick: async () => {
          if (!mg.value || !(await confirmDialog("Merge this case?", "Its timeline and evidence move into the other case and this one becomes read-only. This cannot be undone from the console.", "Merge", true))) return;
          refreshCase(api("POST", `/api/cases/${c.id}/merge`, { into: mg.value }));
        } }, "Merge"))) : null));
}
async function openCase(c0) {
  let c = c0;
  try { c = await api("GET", "/api/cases/" + c0.id); } catch { /* older server: list row only */ }
  let others = []; try { others = (await api("GET", "/api/cases?limit=200")).filter((x) => x.id !== c0.id && x.status !== "merged"); } catch { /* ignore */ }
  const tags = c.tags || JSON.parse(c.tags_json || "[]");
  const w = can("cases.write");
  let close;
  const body = h("div", { class: "stack" });
  const refreshCase = async (p) => { try { c = await p; close(); openCase(c); render(true); } catch (e) { fail(e); } };
  const statusSel = h("select", { class: "input", id: "case-status", disabled: !w, style: "width:auto" }, CASE_STATUS.map((s) => h("option", { value: s, selected: s === c.status ? "" : null }, s.replace("_", " "))));
  statusSel.addEventListener("change", () => refreshCase(api("PATCH", "/api/cases/" + c.id, { status: statusSel.value })));
  const assignIn = h("input", { class: "input", id: "case-assignee", value: c.assignee || "", placeholder: "unassigned", disabled: !w });
  const comment = h("textarea", { class: "input", id: "case-comment", placeholder: "Add a note to the timeline", "aria-label": "Comment", maxlength: "4000" });
  add(body, [
    h("div", { class: "row" }, h("span", { class: "b sev-" + c.severity }, c.severity), statusBadge(c.status), slaBadge(c), h("span", { class: "muted" }, "opened " + fmtTime(c.created_at))),
    failedRunsBanner(c, () => close()),
    c.merged_into ? h("div", { class: "warnline" }, "Merged into ", h("button", { class: "linkbtn", type: "button", onclick: () => { close(); openCase({ id: c.merged_into }); } }, c.merged_into)) : null,
    tags.length ? h("div", { class: "chips" }, tags.map((t) => h("span", { class: "b" }, t))) : null,
    h("div", { class: "fieldrow" },
      h("div", { class: "field" }, h("label", { for: "case-status" }, "Status"), statusSel),
      h("div", { class: "field" }, h("label", { for: "case-assignee" }, "Assignee"), h("div", { class: "row", style: "flex-wrap:nowrap" }, assignIn,
        w ? h("button", { class: "btn sm", type: "button", onclick: () => refreshCase(api("PATCH", "/api/cases/" + c.id, { assignee: assignIn.value.trim() || null })) }, "Set") : null,
        w && S.me && !S.me.bootstrap ? h("button", { class: "btn sm ghost", type: "button", onclick: () => refreshCase(api("PATCH", "/api/cases/" + c.id, { assignee: S.me.name })) }, "Me") : null))),
    h("div", { class: "row" }, h("button", { class: "btn", type: "button", id: "case-brief", onclick: () => openBrief(c.id) }, icon("log"), "Handover brief"),
      c.event_id ? h("button", { class: "btn", type: "button", onclick: () => openEvent(c.event_id) }, icon("event"), "Source event") : null,
      // a case a person opened has no run: offer no link rather than one that goes nowhere
      c.run_id ? h("a", { class: "btn", href: "#/runs/" + c.run_id, onclick: () => close() }, icon("run"), "Run that opened it") : null,
      h("button", { class: "btn ghost", type: "button", "data-testid": "explain-case", onclick: () => anaCase(c) }, icon("ai"), "Explain this")),
    c.timeline ? h("section", { class: "stack", style: "gap:8px" }, h("div", { class: "lab" }, "Timeline"),
      h("ol", { class: "timeline" }, c.timeline.map((t) => h("li", { class: "tl " + (t.kind === "comment" || t.kind === "rerun_joined" ? "" : t.kind === "run_failed" ? "failed" : "succeeded") },
        h("span", { class: "ic", "aria-hidden": "true" }, icon(t.kind === "comment" ? "log" : t.kind === "rerun_joined" ? "run" : t.kind === "assigned" ? "dot" : t.kind === "evidence" ? "event" : t.kind === "run_failed" ? "alert" : "check")),
        h("div", { class: "body", style: "gap:2px" }, h("div", null, h("b", null, String(t.actor || "").replace(/^(user|human):/, "")), " ", h("span", { class: "muted", style: "font-size:12px" }, ago(t.ts))), h("div", { style: "overflow-wrap:anywhere;white-space:pre-wrap" }, timelineText(t))))))) : null,
    c.timeline && w ? h("div", { class: "stack", style: "gap:8px" }, comment, h("button", { class: "btn", type: "button", style: "align-self:flex-start", onclick: () => { if (comment.value.trim()) refreshCase(api("POST", `/api/cases/${c.id}/comments`, { text: comment.value.trim() })); } }, icon("plus"), "Add comment")) : null,
    c.timeline && w && !c.merged_into ? caseActions(c, others, refreshCase) : null,
    c.links && c.links.length ? h("section", null, h("div", { class: "lab" }, "Linked"), h("ul", { style: "margin:6px 0 0;padding-left:18px" }, c.links.map((l) => h("li", { class: "mono", style: "font-size:12.5px" }, `${l.kind} ${l.ref}${l.note ? " · " + l.note : ""}`)))) : null]);
  close = drawer(c.title, body, h("span", { class: "mono muted", style: "font-size:12px" }, c.id));
}

// ---------- library: original playbook templates ----------
const TEMPLATES = [
  { id: "phish-triage", cat: "Email", name: "Phishing report triage", d: "AI reads a reported email, a human confirms, a case opens with the verdict.", steps: [
    { id: "classify", type: "ai", instruction: "Is this reported email phishing? Reply as JSON with verdict (phishing, spam or benign), severity and indicators (urls, senders).", input: "{{ event.body }}", expect_keys: ["verdict", "severity"] },
    { id: "confirm", type: "approval", message: "AI says {{ steps.classify.output.json.verdict }} ({{ steps.classify.output.json.severity }}). Open a case?" },
    { id: "case", type: "case", title: "Reported email: {{ steps.classify.output.json.verdict }}", severity: "{{ steps.classify.output.json.severity }}", tags: ["phishing"] }] },
  { id: "impossible-travel", cat: "Identity", name: "Impossible travel", d: "Sign-ins from two distant places in a short time: summarize and open a high case.", steps: [
    { id: "explain", type: "ai", instruction: "Explain this sign-in anomaly for an analyst in two sentences. Reply as JSON with summary and severity.", input: "{{ event.body }}", expect_keys: ["summary", "severity"] },
    { id: "case", type: "case", title: "Impossible travel: {{ default(event.body.user, 'unknown user') }}", severity: "high", tags: ["identity", "travel"] }] },
  { id: "isolate-host", cat: "Endpoint", name: "Isolate an infected host", d: "Malware alert: a human approves, then the EDR isolates the host. Uses a sealed API key.", steps: [
    { id: "approve", type: "approval", message: "Isolate {{ default(event.body.host, 'the host') }} for {{ default(event.body.alert, 'this alert') }}?" },
    { id: "isolate", type: "http", method: "POST", url: "https://edr.example.com/api/hosts/isolate", headers: { authorization: "Bearer {{ secrets.EDR_TOKEN }}" }, body: { host: "{{ event.body.host }}" } },
    { id: "case", type: "case", title: "Host isolated: {{ event.body.host }}", severity: "critical", tags: ["endpoint", "contained"] }] },
  { id: "notify-chat", cat: "Chat", name: "AI summary to chat, after approval", d: "Summarize an alert and post it to a chat webhook, but only after a human reviews the AI text.", steps: [
    { id: "summary", type: "ai", instruction: "Summarize this alert for a chat channel in one sentence. Reply as JSON with summary.", input: "{{ event.body }}", expect_keys: ["summary"] },
    { id: "review", type: "approval", message: "Post this to chat? {{ steps.summary.output.json.summary }}" },
    { id: "post", type: "http", method: "POST", url: "https://chat.example.com/hooks/{{ secrets.CHAT_HOOK_ID }}", body: { text: "{{ steps.summary.output.json.summary }}" } }] },
  { id: "ioc-enrich", cat: "Threat intel", name: "Enrich an IP indicator", d: "Look up the source IP with a threat-intel API and open a case only when it is known-bad.", steps: [
    { id: "lookup", type: "http", method: "GET", url: "https://intel.example.com/v1/ip/{{ event.body.src_ip }}", headers: { "x-api-key": "{{ secrets.INTEL_KEY }}" }, allow_failure: true },
    { id: "case", type: "case", when: "steps.lookup.output.status == 200", title: "Known-bad IP {{ event.body.src_ip }}", severity: "high", tags: ["ioc"] }] },
  { id: "critical-router", cat: "Routing", name: "Critical alerts straight to a case", d: "Only critical alerts become cases; everything else is logged.", trigger_when: "event.body.severity == 'critical'", steps: [
    { id: "case", type: "case", title: "{{ default(event.body.alert, 'Critical alert') }}", severity: "critical", tags: ["critical"] }] },
  { id: "record", cat: "Basics", name: "Record every event", d: "One log line per event. A safe first workflow while you explore a new source.", steps: [
    { id: "note", type: "log", message: "Received {{ event.id }} on {{ event.hook }}" }] },
  { id: "offboard", cat: "Identity", name: "Offboarding check", d: "When HR sends a leaver, a human confirms and the identity provider disables the account.", steps: [
    { id: "confirm", type: "approval", message: "Disable the account of {{ event.body.user }} (last day {{ default(event.body.last_day, 'today') }})?" },
    { id: "disable", type: "http", method: "POST", url: "https://idp.example.com/api/users/{{ event.body.user }}/suspend", headers: { authorization: "Bearer {{ secrets.IDP_TOKEN }}" } },
    { id: "case", type: "case", title: "Offboarded {{ event.body.user }}", severity: "low", tags: ["offboarding"] }] },
];
function useTemplate(t) {
  const sel = h("select", { class: "input", id: "tpl-hook" }, sourceHooks().map((x) => h("option", { value: x.id }, x.name)), h("option", { value: "*" }, "Any hook (*)"));
  const close = modal("Use “" + t.name + "”", h("div", { class: "stack" },
    h("p", { class: "muted", style: "margin:0" }, t.d),
    h("div", { class: "field" }, h("label", { for: "tpl-hook" }, "Which hook should start it?"), sel,
      sourceHooks().length ? null : h("span", { class: "hint" }, "No hooks yet: it will listen to any hook. ", h("button", { class: "linkbtn", type: "button", onclick: () => { close(); openWizard(); } }, "Connect a tool first"))),
    secretRefs(t.steps).length ? h("div", { class: "warnline" }, icon("key"), "Needs secret " + secretRefs(t.steps).join(", ") + ". Add it under Settings before enabling.") : null,
    h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn primary", type: "button", onclick: () => {
      const hk = sel.value || "*";
      S.draft = { id: slug(t.id + (hk !== "*" ? "-" + hookName(hk) : "")), name: t.name, trigger: { hook: hk, ...(t.trigger_when ? { when: t.trigger_when } : {}) }, steps: JSON.parse(JSON.stringify(t.steps)) };
      close(); go("workflows", "new");
    } }, "Open in the builder", icon("arrow")))));
}
// Packs: declarative integrations. Each action is callable from a workflow; hosts outside egress_hosts are refused.
// ---------- pack settings: where a pack sends, set by an admin ----------
// Changing an address changes where the pack's secrets are sent, so the dialog and the confirm both say where and which.
const hostList = (text) => String(text).split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
// An address setting whose host is not allowed would only fail at run time, so it is said before saving.
function packSettingsProblem(config, hosts) {
  if (!hosts.length) return "List at least one host this pack may send to.";
  for (const [key, value] of Object.entries(config)) {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value)) continue;
    let u;
    try { u = new URL(value); } catch { return `"${key}" is not a valid address.`; }
    if (!hosts.includes(u.host) && !hosts.includes(u.hostname)) return `"${key}" points at ${u.host}, which is not in the allowed hosts. The pack would be blocked.`;
  }
  return "";
}
// What the dialog starts from. A configured pack shows its saved values (the server sends them to users.manage), never the
// pack's defaults: those would pass for the operator's own. Saving replaces everything, so a saved value with no field here
// is named before it is lost.
function packSettingsStart(k, schema, packDefaults) {
  const saved = k.configured ? k.config : null;
  const from = k.configured ? saved || {} : packDefaults || {};
  const props = Object.fromEntries(Object.entries(schema.properties || {}).map(([n, p]) => {
    const { default: schemaDefault, ...rest } = p;
    const value = from[n] !== undefined ? from[n] : k.configured ? undefined : schemaDefault;
    return [n, value === undefined ? rest : { ...rest, default: value }];
  }));
  if (!k.configured) return { props, note: "" };
  if (!saved) return { props, note: "This pack is configured, but no saved values were sent. Saving replaces its settings, so fill in every field you need." };
  const extra = Object.keys(saved).filter((n) => !(n in props));
  return { props, note: extra.length ? `Saved settings with no field here will be removed if you save: ${extra.join(", ")}.` : "" };
}
async function packSettings(k) {
  let pack;
  try { pack = (await api("GET", "/api/packs/" + k.id)).pack; } catch (e) { return fail(e); }
  const schema = pack.config_schema || { type: "object", properties: {} };
  const { props, note } = packSettingsStart(k, schema, pack.config);
  const form = schemaInputs({ ...schema, properties: props }, "pk-" + k.id);
  const hosts = h("input", { class: "input mono", id: "pk-hosts", value: (k.egress_hosts || []).join(", "), spellcheck: "false", autocomplete: "off" });
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad);overflow-wrap:anywhere", "data-testid": "pack-error" });
  let close;
  const save = async () => {
    err.textContent = "";
    const config = form.read(), allowed = hostList(hosts.value);
    const missing = (schema.required || []).filter((n) => config[n] === undefined);
    const problem = missing.length ? `Fill in: ${missing.join(", ")}.` : packSettingsProblem(config, allowed);
    if (problem) { err.textContent = problem; return; }
    const secrets = k.secrets || [];
    if (!(await confirmDialog("Save where this pack sends?", `${k.name} will be allowed to send to: ${allowed.join(", ")}. ${secrets.length ? `Its requests carry the secret${secrets.length > 1 ? "s" : ""} ${secrets.join(", ")}, so only list hosts you trust with ${secrets.length > 1 ? "them" : "it"}.` : "It declares no secret."}`, "Save settings"))) return;
    try {
      await api("PUT", `/api/packs/${k.id}/config`, { config, egress_hosts: allowed });
      close(); toast("Settings saved", k.name + " sends to " + allowed.join(", "), "ok", "library"); render(true);
    } catch (e) { err.textContent = e.body && e.body.errors ? e.body.errors.join("; ") : e.message; }
  };
  close = modal(k.name + " settings", h("div", { class: "stack" },
    note ? h("p", { class: "warnline", style: "margin:0", "data-testid": "pack-note" }, icon("alert"), h("span", { style: "flex:1;min-width:0" }, note)) : null,
    ...form.nodes,
    h("div", { class: "field" }, h("label", { for: "pk-hosts" }, "Allowed hosts"), hosts, h("span", { class: "hint" }, "The only hosts this pack's actions can reach, separated by commas. Private and metadata addresses stay blocked.")),
    err, h("button", { class: "btn primary", type: "button", style: "align-self:flex-start", onclick: save }, icon("check"), "Save settings")));
}

function packList(p) {
  const q = h("input", { class: "input", id: "pack-q", placeholder: "Filter packs: slack, okta, virustotal…", "aria-label": "Filter packs" });
  const grid = h("div", { class: "grid-cards", style: "margin-top:12px" });
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const list = p.packs.filter((k) => !t || (k.name + " " + k.id + " " + (k.category || "") + " " + (k.vendor || "")).toLowerCase().includes(t));
    grid.replaceChildren(...list.map((k) => h("article", { class: "card stack", style: "gap:8px" },
      h("div", { class: "row" }, h("span", { class: "b info" }, k.category || "pack"), k.verified ? h("span", { class: "b ok" }, "verified") : h("span", { class: "b", title: "Not yet tested against the live API" }, "unverified"), k.configured ? h("span", { class: "b ok" }, "configured") : null),
      h("b", { style: "font-size:15px" }, k.name), k.description ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, k.description) : null,
      h("div", { class: "muted", style: "font-size:12.5px" }, plural(Object.keys(k.actions || {}).length, "action") + " · egress " + ((k.egress_hosts || []).join(", ") || "none") + ((k.secrets || []).length ? " · secrets " + k.secrets.join(", ") : "")),
      can("users.manage") ? h("button", { class: "btn sm", type: "button", style: "align-self:flex-start", "aria-label": "Settings for the " + k.name + " pack", "data-pack-settings": k.id, onclick: () => packSettings(k) }, icon("settings"), "Settings") : null,
      h("details", { class: "io" }, h("summary", null, "Actions"), h("ul", { style: "margin:6px 0 0;padding-left:18px;font-size:13px" }, Object.entries(k.actions || {}).map(([n, a]) => h("li", null, h("span", { class: "mono" }, k.id + "." + n), " ", a.title || "", a.requires_approval ? h("span", { class: "b warn", style: "margin-left:6px" }, "needs approval") : null)))))));
    if (!list.length) grid.append(h("p", { class: "muted" }, "No pack matches."));
  };
  q.addEventListener("input", draw); draw();
  return h("div", null, h("p", { class: "muted", style: "margin:4px 0 10px;font-size:13px" }, plural(p.packs.length, "pack") + " loaded" + (p.errors && p.errors.length ? `, ${p.errors.length} rejected by validation` : "") + ". Packs are data, not code: a manifest of actions, input schemas and the only hosts each may reach."), q, grid);
}
ROUTES.library = {
  title: "Library",
  async render() {
    await refreshCounts();
    // older servers have neither (404); any other failure is false here and said on the page, never shown as "none"
    const older = (e) => (e.status === 404 ? null : false);
    const [packs, gallery] = await Promise.all([api("GET", "/api/packs").catch(older), api("GET", "/api/templates").catch(older)]);
    const cats = [...new Set(TEMPLATES.map((t) => t.cat))];
    return h("div", null,
      pageHead("Library", "Ready-made playbooks you can open in the builder and adapt. Every one keeps the guardrails: AI output needs a human before it acts."),
      h("div", { class: "board stack" },
        gallery === false ? notLoaded("The playbook gallery") : gallery && gallery.templates && gallery.templates.length ? galleryView(gallery) : null,
        h("h2", null, gallery && gallery.templates && gallery.templates.length ? "Quick starts" : "Playbook templates"),
        h("div", { class: "grid-cards" }, TEMPLATES.map((t) => h("article", { class: "card stack", style: "gap:10px" },
          h("div", { class: "row" }, h("span", { class: "b info" }, t.cat), h("span", { class: "muted", style: "font-size:12.5px" }, plural(t.steps.length, "step"))),
          h("b", { style: "font-size:15.5px" }, t.name), h("p", { class: "muted", style: "margin:0;font-size:13.5px" }, t.d),
          h("div", { class: "row", style: "gap:4px" }, t.steps.map((s) => h("span", { class: "b step t-" + s.type }, icon(STEP_META[s.type].ic), STEP_META[s.type].label))),
          can("workflows.write") ? h("button", { class: "btn", type: "button", style: "align-self:flex-start", onclick: () => useTemplate(t) }, "Use this template", icon("arrow")) : null))),
        h("p", { class: "muted", style: "margin:0;font-size:13px" }, `${TEMPLATES.length} templates across ${cats.length} areas. Example hosts (example.com) are placeholders: point them at your tools.`),
        h("section", { class: "card flat" }, h("h2", null, "Integration packs"),
          packs === false ? notLoaded("Integration packs") : packs && packs.packs && packs.packs.length ? packList(packs) : empty("library", "Packs plug in here", "Packs are declarative integrations (chat, ticketing, EDR, identity, threat intel) with their own egress allow-list. None are loaded yet."))));
  },
};

// ---------- learn: guided labs that check themselves ----------
const flag = (k) => store.get("lab." + k, "") === "1";
const setFlag = (k) => store.set("lab." + k, "1");
ROUTES.learn = {
  title: "Learn",
  async render() {
    await refreshCounts();
    const [events, runs] = await Promise.all([api("GET", "/api/events?limit=1"), api("GET", "/api/runs?limit=200")]);
    const wf = S.workflows.map((w) => w.workflow);
    const hasType = (t) => wf.some((w) => w.steps.some((s) => s.type === t));
    const decided = (await api("GET", "/api/approvals?status=approved&limit=1")).length + (await api("GET", "/api/approvals?status=rejected&limit=1")).length;
    const labs = [
      { t: "1 · Your first webhook", d: "Connect a tool, send a signed event, and see what SANTO learned.", steps: [
        ["Create a hook", sourceHooks().length > 0, () => openWizard()], ["Send it an event", events.length > 0, () => (sourceHooks()[0] ? go("hooks", sourceHooks()[0].id) : openWizard())], ["Open the hook and read its learned fields", flag("fields"), () => { setFlag("fields"); sourceHooks()[0] ? go("hooks", sourceHooks()[0].id) : openWizard(); }]] },
      { t: "2 · Triage with AI", d: "Let the AI summarize an event, and see why its answer is treated as untrusted.", steps: [
        ["Build a workflow with an “Ask AI” step", hasType("ai"), () => useTemplate(TEMPLATES[0])], ["Run it on an event", runs.some((r) => (S.workflows.find((w) => w.id === r.workflow_id) || { workflow: { steps: [] } }).workflow.steps.some((s) => s.type === "ai")), () => go("hooks")], ["Open the run and find the UNTRUSTED block", flag("untrusted"), () => { setFlag("untrusted"); go("runs"); }]] },
      { t: "3 · Add a human in the loop", d: "Pause a workflow before it acts, then decide from the inbox.", steps: [
        ["Add an “Ask a human” step", hasType("approval"), () => go("workflows")], ["Approve or reject a request", decided > 0, () => go("approvals")]] },
      { t: "4 · Prove what happened", d: "Every change is hash-chained. Verify the chain yourself.", steps: [
        ["Open the audit chain and press Verify", flag("verified"), () => go("audit")]] },
    ];
    const gloss = [["Hook", "A unique URL on the universal listener. It authenticates the sender, stores the raw event immutably and learns its shape."], ["Workflow", "A trigger plus ordered steps. Versioned; a running run keeps the version it started with."],
      ["Untrusted / taint", "Anything an AI step returns is tainted. Tainted data can be read and shown, but an outbound call that uses it needs a human approval after the AI step."],
      ["Approval", "A step that pauses the run until a person decides. The decision, the person and the note go on the audit chain."], ["Pseudonymization", "Before data goes to an AI provider, emails, IPs and tokens are replaced with stable placeholders."],
      ["Audit chain", "Each audit entry includes the hash of the previous one, so any edit or deletion breaks verification."], ["Egress guard", "HTTP steps cannot reach private networks or cloud metadata addresses, checked at connect time."]];
    return h("div", null,
      pageHead("Learn", "Short labs that check themselves as you go, plus the ideas behind the guardrails."),
      h("div", { class: "board stack" },
        h("div", { class: "grid-cards" }, labs.map((l) => { const done = l.steps.filter((s) => s[1]).length; return h("article", { class: "card lesson" },
          h("div", { class: "row" }, h("b", { style: "flex:1;font-size:15.5px" }, l.t), h("span", { class: "b " + (done === l.steps.length ? "ok" : "") }, `${done}/${l.steps.length}`)),
          h("p", { class: "muted", style: "margin:0;font-size:13.5px" }, l.d),
          h("ol", null, l.steps.map(([t, ok, act]) => h("li", { class: ok ? "done" : null }, ok ? h("span", null, t, " ", h("span", { class: "sr" }, "(done)"), "✓") : h("button", { class: "linkbtn", type: "button", onclick: act }, t))))); })),
        h("section", { class: "card flat" }, h("h2", null, "Glossary"), h("dl", { class: "gloss" }, gloss.map(([k, v]) => [h("dt", null, k), h("dd", null, v)])))));
  },
};

// ---------- audit chain ----------
ROUTES.audit = {
  title: "Audit chain", live: true,
  async render() {
    const [rows, v] = await Promise.all([api("GET", "/api/audit?limit=200"), auditVerify()]);
    const result = h("div", { class: v.ok ? "okline" : "errlist", role: "status", style: v.ok ? null : "list-style:none;padding:10px 14px" }, v.ok ? `Verified: ${v.count} entries, each linked to the previous by SHA-256. Head ${v.head.slice(0, 16)}…` : `Broken at entry ${v.brokenAt}. Something changed the log outside SANTO.`);
    return h("div", null,
      pageHead("Audit chain", "Every change in the platform, in order, hash-chained. Verification recomputes every link.",
        // a chain checked only by the server that holds it cannot show a rewritten or cut-off record; a copy kept elsewhere can
        can("audit.export") ? h("button", { class: "btn", type: "button", id: "audit-export", onclick: () => downloadAuthed("/api/audit/export", `santo-audit-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.json`, "application/json") }, icon("arrow"), "Download signed export") : null,
        h("button", { class: "btn primary", type: "button", id: "verify-btn", onclick: async () => { setFlag("verified"); try { const r = await auditVerify(true); toast(r.ok ? "Chain verified" : "Chain broken", r.ok ? `${r.count} entries check out.` : `First bad entry: ${r.brokenAt}`, r.ok ? "ok" : "bad", "chain"); render(true); } catch (e) { fail(e); } } }, icon("chain"), "Verify now")),
      h("div", { class: "board stack" }, result,
        can("audit.export") ? h("p", { class: "muted", style: "margin:0;font-size:13px;overflow-wrap:anywhere", "data-testid": "audit-export-why" }, "This check runs on the server that holds the record. To catch a record that was rewritten or cut off, keep a signed export somewhere else and check it offline with ", h("span", { class: "mono" }, "node verifier/verify-audit.ts <export.json> --public-key <key>"), ". Get the public key separately; do not trust the one inside the file. Each download is itself recorded here.") : null,
        h("div", { class: "tbl-wrap" }, h("table", null, h("thead", null, h("tr", null, ["#", "When", "Who", "What", "Hash"].map((c) => h("th", { scope: "col", class: c === "Hash" || c === "Who" ? "hide-sm" : null }, c)))),
          h("tbody", null, rows.map((r) => { const e = { ...r, data: safeParse(r.data_json) }; return h("tr", null, h("td", { class: "mono" }, r.seq), h("td", { title: fmtTime(r.ts) }, ago(r.ts)), h("td", { class: "hide-sm" }, h("span", { class: "b" + (r.actor.startsWith("human:") ? " info" : "") }, r.actor)), h("td", null, describe(e).text), h("td", { class: "hide-sm mono muted", title: r.entry_hash }, r.entry_hash.slice(0, 12) + "…")); }))))));
  },
};

// ---------- decoy secrets: an early warning with nothing to build (admins only; which secret is a decoy is itself secret) ----------
function decoyCard(list, names) {
  const head = [h("h2", null, "Decoy secrets"), h("p", { class: "muted", style: "margin:0;font-size:13px" }, "A decoy is a secret nothing real uses. If anything uses it, a critical case opens. The decoy value is still handed over, so whoever took it is not tipped off.")];
  if (!list) return h("section", { class: "card flat stack", "data-testid": "decoys" }, ...head, notLoaded("Decoy secrets"));
  const free = names.filter((n) => !list.some((c) => c.name === n));
  const sel = h("select", { class: "input", id: "decoy-name" }, free.map((n) => h("option", { value: n }, n)));
  const mark = async () => {
    const name = sel.value;
    if (!(await confirmDialog("Make this a decoy?", `From now on every use of ${name} opens a critical case. Choose only a secret that no real workflow or pack uses. There is no way to unmark it from this console.`, "Make it a decoy", true))) return;
    try { await api("POST", `/api/secrets/${encodeURIComponent(name)}/canary`, {}); toast("Decoy set", name + " now raises a case when used.", "ok", "key"); render(true); }
    catch (e) { fail(e); }
  };
  return h("section", { class: "card flat stack", "data-testid": "decoys" }, ...head,
    list.length ? h("ul", { class: "light-samples" }, list.map((c) => h("li", { "data-decoy": c.name }, h("span", null, h("b", { class: "mono" }, c.name),
      h("span", { class: "muted", style: "display:block;font-size:13px" }, c.trips ? `used ${plural(c.trips, "time")}, last ${ago(c.last_trip_at)}` : "never used since it was marked")),
      h("div", null, h("span", { class: "b " + (c.trips ? "bad" : "") }, c.trips ? "tripped" : "quiet"))))) : h("p", { class: "muted", style: "margin:0" }, "No decoys yet."),
    free.length ? h("div", { class: "row", style: "gap:8px;align-items:flex-end" }, h("div", { class: "field", style: "flex:1;min-width:180px" }, h("label", { for: "decoy-name" }, "A stored secret to use as a decoy"), sel),
      h("button", { class: "btn", type: "button", id: "decoy-mark", onclick: mark }, icon("shield"), "Make it a decoy"))
      : h("p", { class: "muted", style: "margin:0;font-size:13px" }, "To add one, store a new secret above with a made-up value, then mark it here."));
}

// ---------- settings ----------
ROUTES.settings = {
  title: "Settings",
  async render() {
    const names = await api("GET", "/api/secrets");
    const decoys = can("users.manage") ? await api("GET", "/api/secrets/canaries").catch(() => null) : undefined;
    // admin only, like the routes: each secret's limit and what the team confirmed. The names are read only when a limit needs them.
    const limits = can("users.manage") ? await api("GET", "/api/secrets/limits").catch(() => null) : null;
    const facts = (limits || []).some((r) => r.scopes) ? await limitFacts().catch(() => null) : null;
    const memory = can("users.manage") ? await api("GET", "/api/memory").catch(() => null) : undefined;
    const ingIn = h("input", { class: "input mono", id: "set-ing", value: ingressBase(), onchange: () => { store.set(INGRESS_KEY, ingIn.value.trim()); toast("Saved", "Hook URLs now use " + ingressBase(), "ok", "check"); } });
    const sn = h("input", { class: "input mono", id: "sec-name", placeholder: "EDR_TOKEN", pattern: "[A-Za-z0-9_]{1,64}", required: true });
    const sv = h("input", { class: "input", id: "sec-val", type: "password", autocomplete: "off", required: true });
    return h("div", null,
      pageHead("Settings", "Who you are, where senders reach you, and the secrets your workflows may use."),
      h("div", { class: "board stack" },
        h("div", { class: "grid2" },
          h("section", { class: "card flat stack" }, h("h2", null, "You and this console"),
            h("div", { class: "field" }, h("span", { class: "lbl" }, "Signed in as"), h("div", { class: "row" }, h("b", null, me()), S.me ? h("span", { class: "b" }, S.me.role) : null, h("a", { class: "linkbtn", href: "#/access" }, S.me && S.me.bootstrap ? "Create your admin account" : "People and tokens")),
              h("span", { class: "hint" }, "Every decision and change is recorded on the audit chain under this name.")),
            h("div", { class: "field" }, h("label", { for: "set-ing" }, "Public ingress address"), ingIn, h("span", { class: "hint" }, "Used to build hook URLs. Put TLS in front of it before exposing it beyond this machine.")),
            h("div", { class: "row" }, h("span", { style: "flex:1;font-weight:650;font-size:13px" }, "Dark theme"), enableSwitch(S.theme === "dark", "Dark theme", async (v) => applyTheme(v ? "dark" : "light")))),
          h("section", { class: "card flat stack" }, h("h2", null, "Secrets"),
            h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Sealed with AES-GCM. Values are never shown again, masked in every run record, and usable only inside HTTP steps as {{ secrets.NAME }}."),
            secretList(names, limits, facts),
            !can("secrets.write") ? null : h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); try { await api("POST", "/api/secrets", { name: sn.value.trim(), value: sv.value }); sv.value = ""; toast("Secret stored", sn.value + " is sealed.", "ok", "key"); render(true); } catch (x) { fail(x); } } },
              h("div", { class: "fieldrow" }, h("div", { class: "field" }, h("label", { for: "sec-name" }, "Name"), sn), h("div", { class: "field" }, h("label", { for: "sec-val" }, "Value"), sv)),
              h("button", { class: "btn", type: "submit", style: "align-self:flex-start" }, icon("plus"), "Store secret")))),
        decoys === undefined ? null : decoyCard(decoys, names),
        memory === undefined ? null : memoryCard(memory),
        h("section", { class: "card flat stack", "data-quiet": "" }, h("h2", null, "Quiet hours"),
          h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Rest is part of the job. During quiet hours this browser stops popping up live notifications (failures still show). Nothing is lost: events stay on the feed and the audit chain. This is a preference for this browser only; it does not pause any workflow."),
          h("div", { class: "row" }, h("span", { style: "flex:1;font-weight:650;font-size:13px" }, "Mute live notifications"), enableSwitch(store.get("quiet.on", "") === "1", "Mute live notifications in quiet hours", async (v) => store.set("quiet.on", v ? "1" : ""))),
          h("div", { class: "fieldrow" }, [["quiet.from", "From", "22:00"], ["quiet.to", "Until", "07:00"]].map(([k, l, d]) => h("div", { class: "field" }, h("label", { for: "q-" + k }, l), h("input", { class: "input", id: "q-" + k, type: "time", value: store.get(k, d), onchange: (e) => store.set(k, e.target.value || d) }))))),
        h("section", { class: "card flat stack" }, h("h2", null, "Session"),
          h("p", { class: "muted", style: "margin:0;font-size:13px" }, "The API token is kept in this browser tab only and sent as a header, never as a cookie."),
          h("button", { class: "btn danger", type: "button", style: "align-self:flex-start", onclick: () => logout("Disconnected.") }, "Disconnect"))));
  },
};
