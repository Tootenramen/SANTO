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
async function openEvent(id) {
  try {
    const [e, cases] = await Promise.all([api("GET", "/api/events/" + id), api("GET", "/api/cases?limit=500").catch(() => null)]);
    let close = () => {};
    close = drawer("Event", h("div", { class: "stack" },
      h("div", { class: "row" }, h("span", { class: "b info" }, hookName(e.hook)), h("span", { class: "b" }, e.content_type), h("span", { class: "muted" }, fmtTime(e.received_at)),
        h("button", { class: "btn ghost sm", type: "button", "data-testid": "explain-event", onclick: () => anaEvent(e, caseOfEvent(cases, id)) }, icon("ai"), "Explain this")),
      memoryNotes(e.memory), // above the answer card, whose output list would push it out of sight
      answerCard(id, e.answer, () => close(), { runs: e.runs, caseId: caseOfEvent(cases, id) }),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Payload (as received, rendered as text)"), h("pre", { class: "code" }, pretty(e.body))),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "SHA-256 of the raw body"), h("pre", { class: "code" }, e.raw_sha256)),
      h("details", { class: "io" }, h("summary", null, "Headers and query"), h("pre", { class: "code" }, pretty({ headers: e.headers, query: e.query }))),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Runs it started"),
        e.runs.length ? h("div", { class: "list" }, e.runs.map((r) => h("a", { class: "li", href: "#/runs/" + r.id }, h("span", { class: "dot", style: "--c:var(--c-purple)" }, icon("run")), h("span", null, h("div", { class: "ttl" }, wfName(r.workflow_id)), h("div", { class: "sub mono" }, r.id)), r.unconfirmed ? h("span", { class: "row", style: "gap:6px;justify-content:flex-end" }, statusBadge(r.status), unsureBadge()) : statusBadge(r.status))))
          : h("p", { class: "muted", style: "margin:0" }, "None. No enabled workflow matched.")),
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
