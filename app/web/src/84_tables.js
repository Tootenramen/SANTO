// ---------- data tables (PAR-6): watchlists, allow-lists, lookups that workflows read and write ----------

// A typed table value: a number, true, false, null or JSON, else text. A long whole number on its own is kept as the text
// typed, so its digits are the ones a lookup returns. Inside JSON it cannot be kept, so the row is not saved.
function tableValue(s) {
  const t = s.trim();
  if (/^-?\d+$/.test(t) && roundsAway(t)) return { value: t };
  if (!/^(-?\d+(\.\d+)?|true|false|null)$/.test(t) && !/^[[{"]/.test(t)) return { value: s };
  let parsed; try { parsed = JSON.parse(t); } catch { return { value: s }; }
  return roundsAway(t) ? { error: "It holds a whole number too large to keep exactly. Put that number in quotes, and it is kept as text." } : { value: parsed };
}
// Rows typed here are human-entered and untainted. Rows a run wrote from AI data stay marked "AI data" until a person
// overwrites them, because a later step that reads them inherits the taint.
const TTL_CHOICES = [["", "Never expires"], ["3600", "1 hour"], ["86400", "1 day"], ["604800", "7 days"], ["2592000", "30 days"]];
function tableView(name, rows) {
  const w = can("workflows.write");
  const k = h("input", { class: "input mono", id: "tr-key", required: true, maxlength: "200", placeholder: "203.0.113.7" });
  const v = h("input", { class: "input", id: "tr-val", placeholder: "known scanner (text, number or JSON)" });
  const ttl = h("select", { class: "input", id: "tr-ttl" }, TTL_CHOICES.map(([x, l]) => h("option", { value: x }, l)));
  const post = (body, msg) => api("POST", `/api/tables/${name}/rows`, body).then(() => { toast(msg, name, "ok", "set"); render(true); }, fail);
  return h("section", { class: "card flat stack", "data-table": name },
    h("div", { class: "card-head" }, h("h2", { class: "grow mono" }, name), h("span", { class: "muted" }, plural(rows.length, "row"))),
    rows.length ? h("div", { class: "tbl-wrap" }, h("table", null,
      h("thead", null, h("tr", null, ["Key", "Value", "Expires", "By", ""].map((c, i) => h("th", { scope: "col", class: i === 2 || i === 3 ? "hide-sm" : null }, c || h("span", { class: "sr-only" }, "Actions"))))),
      h("tbody", null, rows.map((r) => h("tr", { "data-key": r.key },
        h("td", { class: "mono" }, r.key),
        h("td", null, h("span", { class: "mono", style: "overflow-wrap:anywhere" }, typeof r.value === "string" ? r.value : JSON.stringify(r.value)), r.tainted ? h("span", { class: "b warn", style: "margin-left:6px", title: "Written by a run from AI output: reading it needs an approval before any action" }, icon("shield"), "AI data") : null),
        h("td", { class: "hide-sm muted" }, r.expires_at ? ago(r.expires_at).replace(" ago", "") + (r.expires_at > Date.now() ? " left" : "") : "never"),
        h("td", { class: "hide-sm muted" }, r.updated_by),
        h("td", null, w ? h("button", { class: "btn sm ghost icon", type: "button", "aria-label": "Delete " + r.key, onclick: async () => { if (await confirmDialog("Delete " + r.key + "?", "Workflows that look it up will stop finding it.", "Delete", true)) post({ delete: [r.key] }, "Row deleted"); } }, icon("trash")) : null)))))) : h("p", { class: "muted", style: "margin:0" }, "Empty. Add a row below, or let a workflow write here with a “Write to a table” step."),
    w ? h("form", { class: "stack", onsubmit: (e) => { e.preventDefault(); const read = tableValue(v.value); if (read.error) return toast("Row not saved", read.error, "warn", "alert"); post({ rows: [{ key: k.value.trim(), value: read.value, ...(ttl.value ? { ttl_s: Number(ttl.value) } : {}) }] }, "Row saved"); } },
      h("div", { class: "fieldrow" }, h("div", { class: "field" }, h("label", { for: "tr-key" }, "Key"), k), h("div", { class: "field" }, h("label", { for: "tr-val" }, "Value"), v), h("div", { class: "field" }, h("label", { for: "tr-ttl" }, "Expires"), ttl)),
      h("button", { class: "btn", type: "submit", style: "align-self:flex-start" }, icon("plus"), "Add or update row")) : null,
    h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "In a workflow: a “Look up a table” step with table ", h("span", { class: "mono" }, name), ", or the step output ", h("span", { class: "mono" }, "steps.<id>.output.value"), "."));
}
ROUTES.tables = {
  title: "Data tables",
  async render(arg) {
    let list;
    try { list = await api("GET", "/api/tables"); } catch (e) { if (e.status === 404) return h("div", null, pageHead("Data tables", ""), h("div", { class: "board" }, empty("set", "Not on this server", "This server has no data tables yet."))); throw e; }
    const cur = arg && list.find((t) => t.name === arg) ? arg : list[0] && list[0].name;
    const rows = cur ? (await api("GET", `/api/tables/${cur}?limit=500`)).rows : [];
    const nm = h("input", { class: "input mono", id: "tb-name", required: true, pattern: "[a-z][a-z0-9_]{0,39}", placeholder: "known_scanners" });
    const ds = h("input", { class: "input", id: "tb-desc", maxlength: "200", placeholder: "IPs we never page on" });
    return h("div", null,
      pageHead("Data tables", "Watchlists, allow-lists and lookups your workflows read and write: dedupe, suppress, enrich, remember."),
      h("div", { class: "board stack" },
        list.length ? h("div", { class: "chips", role: "group", "aria-label": "Tables" }, list.map((t) => h("a", { class: "chip", href: "#/tables/" + t.name, "aria-current": t.name === cur ? "page" : null, title: t.description || null }, t.name, h("span", { class: "muted" }, " " + t.rows)))) : null,
        cur ? tableView(cur, rows) : empty("set", "No tables yet", "Create one for an allow-list, a list of VIP users or known scanners. Workflows look values up in microseconds and the audit chain records every change."),
        can("workflows.write") ? h("form", { class: "card flat stack", onsubmit: async (e) => { e.preventDefault(); try { await api("POST", "/api/tables", { name: nm.value.trim(), description: ds.value.trim() }); toast("Table created", nm.value.trim(), "ok", "set"); go("tables", nm.value.trim()); } catch (x) { fail(x); } } },
          h("h2", null, "New table"),
          h("div", { class: "fieldrow" }, h("div", { class: "field" }, h("label", { for: "tb-name" }, "Name"), nm, h("span", { class: "hint" }, "Lowercase letters, digits, underscore.")), h("div", { class: "field" }, h("label", { for: "tb-desc" }, "What is it for?"), ds)),
          h("button", { class: "btn", type: "submit", style: "align-self:flex-start" }, icon("plus"), "Create table")) : null));
  },
};
