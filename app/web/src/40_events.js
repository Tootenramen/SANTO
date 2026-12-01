// ===== Events: the immutable raw store =====

function eventTable(rows) {
  return h("div", { class: "tbl-wrap" }, h("table", null,
    h("thead", null, h("tr", null, ["Received", "Hook", "Type", "Size", "Verified by", "Event"].map((c) => h("th", { scope: "col", class: c === "Type" || c === "Size" ? "hide-sm" : null }, c)))),
    h("tbody", null, rows.map((r) => h("tr", null,
      h("td", { title: fmtTime(r.received_at) }, ago(r.received_at)),
      h("td", null, hookName(r.hook_id)),
      h("td", { class: "hide-sm mono" }, r.content_type),
      h("td", { class: "hide-sm" }, r.bytes + " B"),
      h("td", null, h("span", { class: "b " + (r.auth_reason === "operator-test" ? "" : "ok") }, r.auth_reason)),
      h("td", null, h("button", { class: "linkbtn mono", type: "button", onclick: () => openEvent(r.id) }, short(r.id, 12))))))));
}
// What SANTO read from the stored bytes is not always what was sent: a form or an XML body is turned into fields, and an
// EventBridge delivery of a CloudTrail record or a GuardDuty finding gets fields of the record at the top as well, some of
// a finding's under another name, its "account" in place of the sender's. So both are shown, each named for what it is.
const RAW_SHOWN = 200_000; // the server sends no more of the stored text than this
const isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);
// the stored text and what is read, when they are a delivery SANTO may have opened: both keep an object under "detail"
function delivered(raw, body) {
  let sent; try { sent = JSON.parse(raw); } catch { return null; }
  return isRecord(sent) && isRecord(sent.detail) && isRecord(body) && Object.hasOwn(body, "detail") ? sent : null;
}
function addedAtTop(raw, body) {
  const sent = delivered(raw, body);
  return sent ? Object.keys(body).filter((k) => !Object.hasOwn(sent, k)) : [];
}
// text the sender wrote at the top that reads as something else. Only text: a very long number is also read differently,
// because the server keeps its digits and this parse does not.
function changedAtTop(raw, body) {
  const sent = delivered(raw, body);
  return sent ? Object.keys(sent).filter((k) => typeof sent[k] === "string" && Object.hasOwn(body, k) && body[k] !== sent[k]) : [];
}
function openedNote(raw, body) {
  const added = addedAtTop(raw, body), changed = changedAtTop(raw, body);
  if (!added.length && !changed.length) return null;
  const list = (names) => names.slice(0, 8).join(", ") + (names.length > 8 ? ", and more" : "");
  const them = added.length === 1 ? "it" : "them";
  const renamed = added.some((k) => !Object.hasOwn(JSON.parse(raw).detail, k));
  return [
    added.length ? `The sender did not put ${plural(added.length, "field")} at the top: ${list(added)}. SANTO copied ${them} from the record under "detail"${renamed ? " (some from a field with another name there)" : ""}, so playbooks written for the record can read ${them}.` : null,
    changed.length ? `At the top, ${list(changed.map((k) => `"${k}"`))} is not what the sender wrote: SANTO reads another value from the record in its place.` : null,
    "The stored text is unchanged."].filter(Boolean).join(" ");
}
function eventPayload(e) {
  const raw = String(e.raw_text ?? ""), note = openedNote(raw, e.body);
  return [
    h("div", { class: "field" }, h("span", { class: "lbl" }, "Payload as SANTO reads it (rendered as text)"), h("pre", { class: "code" }, pretty(e.body)),
      note ? h("span", { class: "hint", style: "overflow-wrap:anywhere", "data-testid": "payload-added" }, note) : null),
    h("details", { class: "io", "data-testid": "payload-stored" }, h("summary", null, "The text as stored"), h("pre", { class: "code" }, raw || "(empty)"),
      raw.length >= RAW_SHOWN ? h("p", { class: "muted", style: "margin:4px 0 0;font-size:13px" }, `Only the first ${RAW_SHOWN.toLocaleString("en-US")} characters are shown here.`) : null)];
}
// "Why did it not start?" The server (/api/events/:id/explain) judges the workflow as it is NOW. So a "Started" from it,
// for a workflow with no run on this event, is not repeated as if it had run.
function notStarted(e, workflows) {
  const ran = new Set(e.runs.map((r) => r.workflow_id));
  const here = (w) => { const on = w.workflow && w.workflow.trigger && w.workflow.trigger.hook; return on === "*" || on === e.hook; };
  const rest = workflows.filter((w) => !ran.has(w.id));
  return { here: rest.filter(here), elsewhere: rest.filter((w) => !here(w)) };
}
const AS_IT_IS_NOW = "This reads the workflow as it is now. When the event arrived it may have been off, different or not there yet. A hook also starts nothing for a repeat it was set to drop.";
function whyHeadline(why) {
  return /^Started:/.test(why.headline) ? "As the workflow is now, its trigger fits this event, yet the event has no run of it." : why.headline;
}
// the server's sentences name hooks by id; people choose them by name. An id with no known hook stays as it is.
const namedHooks = (text) => String(text).replace(/\bhk_[a-f0-9]+\b/g, (id) => { const n = hookName(id); return n === id ? id : `"${n}"`; });
function whyNotStarted(e) {
  const { here, elsewhere } = notStarted(e, S.workflows);
  if (!here.length && !elsewhere.length) return null;
  const option = (w) => h("option", { value: w.id }, w.name + (w.enabled ? "" : " (off)"));
  const pick = h("select", { class: "input", "aria-label": "Workflow to explain", "data-testid": "why-pick", style: "flex:1;min-width:160px;max-width:100%", onchange: () => out.replaceChildren() },
    here.length ? h("optgroup", { label: "Listening to this hook" }, here.map(option)) : null,
    elsewhere.length ? h("optgroup", { label: "Listening to another hook" }, elsewhere.map(option)) : null);
  const out = h("div", { class: "stack", role: "status", "aria-live": "polite", style: "gap:6px", "data-testid": "why-answer" });
  let asked = 0; // only the answer to the latest question is shown
  const ask = async () => {
    const mine = ++asked, id = pick.value;
    try {
      const why = await api("GET", `/api/events/${e.id}/explain?workflow=${encodeURIComponent(id)}`);
      if (mine !== asked || pick.value !== id) return;
      add((out.replaceChildren(), out), [
        h("b", { style: "overflow-wrap:anywhere" }, namedHooks(whyHeadline(why))),
        why.lines.map((l) => h("div", { class: "mono muted", style: "font-size:12px;overflow-wrap:anywhere" }, l.text)),
        why.fixes.length ? h("ul", { class: "errlist" }, why.fixes.map((f) => h("li", null, namedHooks(f)))) : null,
        h("span", { class: "hint" }, AS_IT_IS_NOW)]);
    } catch (x) { if (mine === asked) out.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "That could not be checked: " + x.message)); }
  };
  return h("details", { class: "io", "data-testid": "why-not" }, h("summary", null, "Why did a workflow not start for this event?"),
    h("div", { class: "stack", style: "gap:8px;margin-top:8px" },
      h("div", { class: "row", style: "flex-wrap:wrap" }, pick, h("button", { class: "btn", type: "button", "data-testid": "why-check", onclick: ask }, "Check")),
      out));
}
async function openEvent(id) {
  try {
    const [e, cases] = await Promise.all([api("GET", "/api/events/" + id), api("GET", "/api/cases?limit=500").catch(() => null)]);
    let close = () => {};
    close = drawer("Event", h("div", { class: "stack" },
      h("div", { class: "row" }, h("span", { class: "b info" }, hookName(e.hook)), h("span", { class: "b" }, e.content_type), h("span", { class: "muted" }, fmtTime(e.received_at)),
        h("button", { class: "btn ghost sm", type: "button", "data-testid": "explain-event", onclick: () => anaEvent(e, caseOfEvent(cases, id)) }, icon("ai"), "Explain this")),
      memoryNotes(e.memory), // above the answer card, whose output list would push it out of sight
      answerCard(id, e.answer, () => close(), { runs: e.runs, caseId: caseOfEvent(cases, id) }),
      eventPayload(e),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "SHA-256 of the raw body"), h("pre", { class: "code" }, e.raw_sha256)),
      h("details", { class: "io" }, h("summary", null, "Headers and query"), h("pre", { class: "code" }, pretty({ headers: e.headers, query: e.query }))),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Runs it started"),
        e.runs.length ? h("div", { class: "list" }, e.runs.map((r) => h("a", { class: "li", href: "#/runs/" + r.id }, h("span", { class: "dot", style: "--c:var(--c-purple)" }, icon("run")), h("span", null, h("div", { class: "ttl" }, wfName(r.workflow_id)), h("div", { class: "sub mono" }, r.id)), r.unconfirmed || r.checked_by ? h("span", { class: "row", style: "gap:6px;justify-content:flex-end" }, statusBadge(r.status), r.unconfirmed ? unsureBadge() : null, r.checked_by ? checkedBadge(r) : null) : statusBadge(r.status))))
          : h("p", { class: "muted", style: "margin:0" }, "None. No enabled workflow matched.")),
      whyNotStarted(e),
      !can("runs.replay") ? null : h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: async () => {
        if (!(await confirmDialog("Replay this event?", "Every enabled workflow whose trigger matches will run again on the stored payload. The original event is not changed.", "Replay"))) return;
        try { const r = await api("POST", `/api/events/${id}/replay`); toast("Replayed", `Started ${plural(r.runs.length, "run")}.`, "ok", "replay"); } catch (x) { fail(x); }
      } }, icon("replay"), "Replay through workflows"))), h("span", { class: "mono muted", style: "font-size:12px" }, short(id, 16)));
  } catch (e) { fail(e); }
}

ROUTES.events = {
  title: "Events", live: true,
  async render(arg, soft) {
    await refreshCounts();
    const filter = store.get("events.hook", "");
    const rows = await api("GET", "/api/events?limit=200" + (filter ? "&hook=" + encodeURIComponent(filter) : ""));
    const sel = h("select", { class: "input", id: "ev-filter", style: "width:auto;min-width:200px;max-width:100%", "aria-label": "Filter by hook", onchange: (e) => { store.set("events.hook", e.target.value); render(true); } },
      h("option", { value: "" }, "All hooks"), S.hooks.map((x) => h("option", { value: x.id, selected: x.id === filter ? "" : null }, x.name)));
    if (arg && !soft) setTimeout(() => openEvent(arg), 0);
    return h("div", null,
      pageHead("Events", "Every request that passed authentication, stored exactly as received. Open one to read the offline answer. Raw events are immutable; replay re-runs workflows on them.", sel),
      h("div", { class: "board" }, rows.length ? eventTable(rows) : empty("event", "No events yet", "Connect a tool and send something. Rejected requests never appear here: nothing is stored for them.",
        h("button", { class: "btn primary", type: "button", onclick: () => openWizard() }, icon("plus"), "Connect a tool"))));
  },
};
