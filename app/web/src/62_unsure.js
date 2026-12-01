// ===== Runs with a call the reply did not confirm =====
// Such a run usually reads "succeeded", so nobody opens it unless something says so. The server marks the run (`unconfirmed`)
// when a pack's own rule did not accept a reply; only a person can find out in the other system whether it happened.

const UNSURE_DAYS = 7;
const UNSURE_ASKED = 500;
// A run that has not finished stays in, however old: the call may have been made today.
function recentUnsure(runs, now) {
  return runs.filter((r) => r.unconfirmed === true && (!r.finished_at || now - r.finished_at < UNSURE_DAYS * 86_400_000));
}
// The events those runs read, for a row about an event. The briefing's own rows do not carry the mark, and a timer tick can
// be on it for this reason alone. An event not in the set is not thereby confirmed (the list may be unread or cut).
const unsureEvents = (marked) => new Set((marked || []).filter((r) => r.unconfirmed === true).map((r) => r.event_id));
const UNSURE_WORDS = "change not confirmed";
// Home: nothing when there is none. `marked` is the newest marked runs, as many as one request gives (null: not read,
// which is not "none").
function unsureNotice(marked) {
  if (!marked) return notLoaded("Whether a change went unconfirmed");
  const list = recentUnsure(marked, Date.now());
  if (!list.length) return null;
  const full = marked.length >= UNSURE_ASKED;
  const shown = list.slice(0, 3);
  return h("section", { class: "warnline", style: "align-items:flex-start", "data-testid": "unsure-home" }, icon("alert"),
    h("div", { class: "stack", style: "gap:6px;flex:1;min-width:0;overflow-wrap:anywhere" },
      h("h2", { style: "margin:0;font-size:15px;color:inherit" }, `${plural(list.length, "run")} with a change that was not confirmed`),
      h("span", null, "A service's reply did not show that it accepted the change. It may or may not have happened, so check in the other system."),
      h("ul", { style: "margin:0;padding-left:18px" }, shown.map((r) => h("li", null, h("a", { href: "#/runs/" + r.id, style: "color:inherit;font-weight:700" }, `${wfName(r.workflow_id)}, ${String(r.status).replace(/_/g, " ")}, ${ago(r.finished_at || r.created_at)}`)))),
      list.length > shown.length ? h("a", { href: "#/runs", style: "color:inherit", onclick: () => store.set("runs.filter", "unconfirmed") }, `${list.length - shown.length} more under Runs, Not confirmed`) : null,
      h("span", { style: "font-size:12px" }, `Finished runs stay in this note for ${UNSURE_DAYS} days: SANTO cannot tell whether someone has checked. After that they are under Runs, Not confirmed.${full ? ` Only the ${UNSURE_ASKED} newest marked runs are looked at, so there may be more.` : ""}`)));
}
