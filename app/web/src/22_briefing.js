// ===== Briefing (APP-8): what came in, what a person should read first, with nothing built =====
// The server's offline rules write it on request (no model, nothing leaves, nothing is written). Two rules for this screen:
// "nothing needs you" is only ever said when everything that came in was read, and no verdict is drawn as safe.
// Titles and hook names are the sender's text: text nodes only.

const BRIEF_RANGES = [[24, "Last 24 hours"], [72, "Last 3 days"], [168, "Last 7 days"]];

// "Do first": CELIA's pick from the same rows. The score is shown as the parts it is added up from.
// An event with no title gets "Event <id>" from the server. That is SANTO's filler, not the sender's words, and an internal
// id is no headline: ownTitle is null then, and a row says what it is and where it came from.
const ownTitle = (title, id) => (title === "Event " + id ? null : title);
const rowName = (i) => ownTitle(i.title, i.event_id) ?? "Untitled event from " + hookName(i.hook);
const scoreLine = (i) => `Score ${i.score}: ${(i.parts || []).map((x) => `${x.reason} +${x.points}`).join("; ")}`;
function firstList(items, doubted) {
  return h("ol", { class: "light-samples brief-list" }, items.map((i) => briefingRow(i, true, doubted)));
}
function firstSection(b, doubted) {
  const items = b.do_first || [];
  if (!items.length) return null;
  return h("section", { class: "card flat stack", "aria-labelledby": "brief-first-h", "data-testid": "brief-first" },
    h("h2", { id: "brief-first-h" }, "Do first"),
    firstList(items, doubted),
    h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, `Picked by CELIA: fixed points, no model. ${b.not_read ? "Only events read so far are scored. " : ""}It points; it changes nothing, and the list below keeps its own order.`));
}

function briefingRow(i, first = false, doubted) {
  const tail = first ? " (do first)" : "";
  const openCase = h("button", { class: "textlink", type: "button", "data-testid": "brief-open-case", "aria-label": "Open a case for " + rowName(i) + tail, onclick: async () => {
    openCase.disabled = true;
    try {
      const r = await api("POST", "/api/cases", { event_id: i.event_id });
      toast(r.created ? "Case opened" : "This event already has a case", r.created ? "The briefing is its first note." : "No second one was opened.", "ok", "case");
      render(true);
    } catch (e) { openCase.disabled = false; fail(e); }
  } }, "Open a case");
  const plain = (t) => t.replace(/ \[[a-z0-9-]+\]/g, "");
  const tone = ANSWER_TONE[i.verdict] ?? "warn";
  return h("li", first ? { "data-first-row": i.event_id } : { "data-brief-row": i.event_id },
    h("div", { class: "brow-top" }, h("span", { class: "state " + tone }, i.verdict), h("span", { class: "meta" }, "severity " + i.severity),
      i.score !== undefined && !first ? h("span", { class: "meta strong" }, "Do first") : null,
      doubted && doubted.has(i.event_id) ? h("span", { class: "state warn", "data-testid": "brief-unconfirmed" }, UNSURE_WORDS) : null,
      i.simulated ? h("span", { class: "state warn" }, "SIMULATED") : null, i.complete ? null : h("span", { class: "state warn" }, "partly read"), i.case_id ? h("span", { class: "meta" }, "has a case") : null,
      i.important ? h("span", { class: "meta strong", "data-testid": "brief-important" }, "names " + i.important.join(", ")) : null,
      i.alike ? h("span", { class: "meta", "data-testid": "brief-alike" }, `+${i.alike} alike`) : null),
    h("b", { class: "brow-title" }, rowName(i)),
    h("span", { class: "brow-line" }, i.why.length ? plain(i.why[0]) : "No known pattern matched. That does not make it safe."),
    h("span", { class: "meta" }, `${i.hook} · ${ago(i.received_at)} · ${i.runs ? plural(i.runs, "run") : "no workflow ran"}`),
    i.why.length || i.score !== undefined || i.alike ? h("details", { class: "why", "data-fold": "why:" + i.event_id + tail }, h("summary", { "aria-label": "Why: " + rowName(i) + tail }, "Why"),
      i.why.length ? h("p", null, i.why.join("; ")) : null,
      i.score !== undefined ? h("p", { "data-testid": "first-score" }, scoreLine(i)) : null,
      i.alike ? h("p", null, `Shown: the newest. ${plural(i.alike, "more event")} with the same hook, title and reading. ${i.case_id ? "" : "A case on this one leaves the others listed."}`) : null) : null,
    h("div", { class: "brow-acts" }, h("button", { class: "textlink", type: "button", "aria-label": "Read the answer for " + rowName(i) + tail, onclick: () => openEvent(i.event_id) }, "Read the answer"),
      i.case_id ? h("button", { class: "textlink", type: "button", "aria-label": "Open the case for " + rowName(i) + tail, onclick: () => go("cases", i.case_id) }, "Open the case") : can("cases.write") ? openCase : null));
}

// Ticks of SANTO's own timer that left nothing to do are counted by the server and not listed: said, so the counts and the
// list are not read as disagreeing, and so "every event read as routine" is never claimed over ticks that did not.
const quietTicksText = (n) => `${plural(n, "schedule tick")} left nothing for a person and ${n === 1 ? "is" : "are"} not listed. ${n === 1 ? "It is" : "They are"} still in the counts above.`;
function briefNothingText(b) {
  if (b.not_read !== 0) return "Nothing needs a person among the events read so far. Others have not been read.";
  if (!b.quiet_ticks) return "Nothing needs a person: every event read as routine or has a resolved case. Routine is not proof.";
  if (b.quiet_ticks >= b.read) return "Nothing needs a person: only schedule ticks came in, and they left nothing to do.";
  return "Nothing needs a person: apart from the schedule ticks, every event read as routine or has a resolved case. Routine is not proof.";
}
ROUTES.briefing = {
  title: "Briefing", live: true,
  async render() {
    const stored = Number(store.get("briefing.hours", "24"));
    const hours = BRIEF_RANGES.some(([v]) => v === stored) ? stored : 24;
    const [b, marked] = await Promise.all([api("GET", "/api/briefing?hours=" + hours), api("GET", "/api/runs?unconfirmed=1&limit=" + UNSURE_ASKED).catch(() => null)]);
    const doubted = unsureEvents(marked);
    const all = b.not_read === 0;
    const range = h("div", { class: "chips", role: "group", "aria-label": "Time range" }, BRIEF_RANGES.map(([v, l]) => h("button", { type: "button", class: "chip", "aria-pressed": v === hours ? "true" : "false", onclick: () => { store.set("briefing.hours", String(v)); render(true); } }, l)));
    const counts = h("div", { class: "row", style: "gap:8px", "data-testid": "brief-counts" },
      ["malicious", "suspicious", "unknown", "benign"].map((v) => h("span", { class: "b " + (b.by_verdict[v] ? ANSWER_TONE[v] : "") }, `${b.by_verdict[v]} ${v === "unknown" ? "cannot call" : v === "benign" ? "routine" : v}`)));
    return h("div", null,
      pageHead("Briefing", "What came in and what a person should read first. Nothing to build.", b.received ? h("button", { class: "btn", type: "button", onclick: () => copyText(b.markdown, "Briefing copied as Markdown") }, icon("copy"), "Copy as Markdown") : null),
      h("div", { class: "board stack" }, range,
        !b.received ? empty("event", "Nothing came in", "No event arrived in this time range, so there is nothing to brief.",
          h("button", { class: "btn primary", type: "button", onclick: () => go("light") }, icon("bolt"), "Try a sample alert"), can("hooks.write") ? h("button", { class: "btn", type: "button", onclick: () => openWizard() }, icon("plus"), "Connect a tool") : null)
          : [h("section", { class: "card flat stack", "aria-labelledby": "brief-sum-h", style: "gap:10px" },
            h("h2", { id: "brief-sum-h" }, `${plural(b.received, "event")} came in; ${b.read} read`), counts,
            h("p", { class: "muted", style: "margin:0;font-size:13.5px" }, `${plural(b.without_a_workflow, "event")} had no workflow and still got an answer. `, h("a", { href: "#/approvals" }, plural(b.approvals_waiting, "approval") + " waiting"), " · ", h("a", { href: "#/cases" }, plural(b.open_cases, "open case"))),
            b.quiet_ticks ? h("p", { class: "muted", style: "margin:0;font-size:13.5px", "data-testid": "brief-quiet-ticks" }, quietTicksText(b.quiet_ticks)) : null,
            all ? null : h("div", { class: "warnline", "data-testid": "brief-not-read" }, icon("alert"), h("span", { style: "flex:1;min-width:180px" }, `${plural(b.not_read, "event")} not in this briefing yet. Anything could be among them. Only the newest 1000 are ever read.`),
              h("button", { class: "btn sm", type: "button", onclick: () => render(true) }, "Read more"))),
          // facts are compared with a bounded amount per request, like the reading itself
          b.memory_not_checked ? h("p", { class: "muted", style: "margin:0;font-size:13px", "data-testid": "brief-memory-unchecked" }, `${plural(b.memory_not_checked, "event")} not yet compared with what your team confirmed, so a row can be missing its note or its place.`) : null,
          firstSection(b, doubted),
          h("section", { class: "card flat stack", "aria-labelledby": "brief-need-h", "data-testid": "brief-needs" },
            h("div", { class: "card-head" }, h("h2", { id: "brief-need-h", class: "grow" }, "Needs a person first"), b.needs_you_total ? h("span", { class: "b warn" }, plural(b.needs_you_events ?? b.needs_you_total, "event")) : null),
            b.needs_you.length ? h("ol", { class: "light-samples brief-list" }, b.needs_you.map((i) => briefingRow(i, false, doubted)))
              : h("p", { class: "muted", style: "margin:0" }, briefNothingText(b)),
            b.needs_you_total > b.needs_you.length ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, `${plural(b.needs_you_total - b.needs_you.length, "more row")} not listed here. Opening and resolving cases brings them up.`) : null)],
        h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "Read by fixed offline rules, not a model. Nothing left this server and nothing was changed or closed.")));
  },
};
