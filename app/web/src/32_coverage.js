// ---------- "What SANTO can read from this source" (`coverage` in /api/hooks/{id}/drafts) ----------
// Said from the field NAMES a source has sent, never their values. Having the fields is not detecting anything, and a
// playbook that is not suggested can still be used, so the block says both. The playbooks that do fit are the drafts.
const coverageField = (p) => String(p).replace(/^\$\.?/, "") || "(the whole body)";
function coverageView(c) {
  const x = c.readable, fields = (list) => list.map(coverageField).join(", ");
  const named = (f, detail) => ({ label: f.label.charAt(0).toUpperCase() + f.label.slice(1), detail });
  return {
    summary: x.summary,
    ready: x.ready.map((f) => named(f, "Reads " + fields(f.reads))),
    // each unmet need is a list of names, any one of which would meet it
    partial: x.partial.map((f) => named(f, `Has ${fields(f.reads)}. Not seen: ${f.missing.map((g) => (g.length > 1 ? "one of " : "") + g.join(", ")).join("; and ")}`)),
    total: x.field_rules_total,
    loose: c.loose_templates,
  };
}
// Open when nothing was drafted, because then it is the answer; folded under drafts, so a phone gets to them first.
function coverageBlock(c, open) {
  // with no event there are no field names, so there is nothing to say beyond "send one", which the card already says
  if (!c || !c.events_seen || !c.readable.fields) return null;
  const v = coverageView(c);
  const rows = (list) => h("ul", { class: "light-samples" }, list.map((f) => h("li", null, h("span", null, h("b", { style: "display:block" }, f.label), h("span", { class: "muted", style: "font-size:13px" }, f.detail)))));
  const fold = (title, list) => !list.length ? null : h("details", { class: "io" }, h("summary", null, title), rows(list));
  return h("details", { "data-testid": "coverage", open: open ? "" : null, style: "border-top:1px solid var(--line);padding-top:12px" },
    h("summary", { style: "cursor:pointer" }, h("b", { style: "font-size:15px" }, "What SANTO can read from this source")),
    h("div", { class: "stack", style: "gap:8px;margin-top:10px" },
      h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Worked out from the field names it has sent, never their values."),
      h("ul", { style: "margin:0;padding-left:18px;display:grid;gap:4px;overflow-wrap:anywhere" }, v.summary.map((s) => h("li", null, s))),
      fold(`Field rules with every field they need (${v.ready.length} of ${v.total})`, v.ready),
      fold(`Field rules still missing a field (${v.partial.length} of ${v.total})`, v.partial),
      h("p", { class: "muted", style: "margin:0;font-size:13px" },
        (v.loose ? `${plural(v.loose, "other playbook")} ${v.loose === 1 ? "shares" : "share"} too few fields to be suggested. ` : "") + "A playbook that is not suggested can still be used: some have no trigger condition, and many use their own field names.")));
}
