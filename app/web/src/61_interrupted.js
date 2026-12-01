// ===== A run cut off by a restart, in the middle of a step that acts =====
// The engine does not try such a step again: the request may or may not have reached the other system. Only a person can
// find out, so it is said on the run, in the activity feed and on Home. The run's error is the engine's own sentence; it is
// matched from its start, so words an event or a service put inside another error do not count.

const CUT_OFF_RUN = /^[A-Za-z0-9_-]+: interrupted: the process stopped during [a-z_]+ step "/;
const CUT_OFF_DAYS = 7;
const CUT_OFF_WHY = "SANTO stopped while this step was under way. It may or may not have taken effect, so SANTO did not try it again. Check in the other system before anything is run again.";
const wasCutOff = (run) => !!run && run.status === "failed" && CUT_OFF_RUN.test(String(run.error || ""));
function cutOffRuns(runs, now) {
  return runs.filter((r) => wasCutOff(r) && !r.checked_by && now - (r.finished_at || r.created_at) < CUT_OFF_DAYS * 86_400_000);
}
// Home: nothing when there is none. A run stays 7 days unless a person records on it that they checked.
// `failed` is the newest failed runs, as many as one request gives (null: not read, which is not "none").
const CUT_OFF_ASKED = 500;
function cutOffNotice(failed) {
  if (!failed) return notLoaded("Whether a restart cut a run off");
  const list = cutOffRuns(failed, Date.now());
  if (!list.length) return null;
  const full = failed.length >= CUT_OFF_ASKED;
  const shown = list.slice(0, 3);
  return h("section", { class: "warnline", style: "align-items:flex-start;background:var(--bad-bg);color:var(--bad)", "data-testid": "cut-off" }, icon("alert"),
    h("div", { class: "stack", style: "gap:6px;flex:1;min-width:0;overflow-wrap:anywhere" },
      h("h2", { style: "margin:0;font-size:15px;color:inherit" }, `${plural(list.length, "run")} cut off by a restart in the last ${CUT_OFF_DAYS} days, not checked yet`),
      h("span", null, "A step that acts was under way. It may or may not have taken effect, and SANTO did not try it again. Check in the other system."),
      h("ul", { style: "margin:0;padding-left:18px" }, shown.map((r) => h("li", null, h("a", { href: "#/runs/" + r.id, style: "color:inherit;font-weight:700" }, `${wfName(r.workflow_id)}, ${ago(r.finished_at || r.created_at)}`)))),
      list.length > shown.length ? h("a", { href: "#/runs", style: "color:inherit", onclick: () => store.set("runs.filter", "failed") }, `${list.length - shown.length} more under Runs, Failed`) : null,
      h("span", { style: "font-size:12px" }, full ? `A run leaves this note when a person records on its page that they checked. Only the ${CUT_OFF_ASKED} newest failed runs are looked at, so there may be more, and a run can leave before ${CUT_OFF_DAYS} days.` : `A run stays here for ${CUT_OFF_DAYS} days, or until a person records on its page that they checked the other system.`)));
}
