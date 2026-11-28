// ---------- reports (PAR-7): how fast, how much automated, what it cost ----------
// Everything comes from GET /api/metrics (computed from the runs, approvals, cases and the AI cost ledger). "Hours saved"
// is the operator's own per-workflow estimate (workflow.minutes_saved), always labelled as an estimate.
const fmtMs = (ms) => ms == null ? "—" : ms < 1000 ? Math.round(ms) + " ms" : ms < 120_000 ? (ms / 1000).toFixed(1) + " s" : ms < 7_200_000 ? Math.round(ms / 60_000) + " min" : (ms / 3_600_000).toFixed(1) + " h";
async function downloadAuthed(path, filename, type) {
  // fetch with the header (the token never goes in a URL), then hand the bytes to the browser as a file
  try {
    const r = await fetch(BASE + path, { headers: { authorization: "Bearer " + S.token }, cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type }));
    const a = h("a", { href: url, download: filename }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { fail(e); }
}
ROUTES.reports = {
  title: "Reports",
  async render() {
    const days = Number(store.get("reports.days", "30"));
    let m;
    try { m = await api("GET", "/api/metrics?days=" + days); }
    catch (e) { if (e.status === 404) return h("div", null, pageHead("Reports", ""), h("div", { class: "board" }, empty("chart", "Not on this server", "This server does not compute metrics yet."))); throw e; }
    const span = h("div", { class: "chips", role: "group", "aria-label": "Period" }, [7, 30, 90].map((d) => h("button", { type: "button", class: "chip", "aria-pressed": d === days ? "true" : "false", onclick: () => { store.set("reports.days", String(d)); render(true); } }, `${d} days`)));
    const tile = (label, value, sub) => h("div", { class: "card flat", style: "padding:14px 16px" }, h("div", { class: "muted", style: "font-size:12.5px" }, label), h("b", { style: "font-size:24px;display:block" }, value), sub ? h("span", { class: "muted", style: "font-size:12px" }, sub) : null);
    const a = m.automation || {}, ai = m.ai || {};
    const noise = can("cases.write") ? await api("GET", "/api/ai/noise?days=14").catch(() => null) : null;
    const wfs = (m.workflows || []).slice().sort((x, y) => y.runs - x.runs);
    return h("div", null,
      pageHead("Reports", `The last ${days} days: how fast incidents move, how much is automated, and what the AI cost.`, span,
        h("button", { class: "btn", type: "button", onclick: () => downloadAuthed(`/api/metrics?days=${days}&format=csv`, `santo-metrics-${days}d.csv`, "text/csv") }, icon("arrow"), "Download CSV")),
      h("div", { class: "board stack" },
        h("div", { class: "grid-cards", style: "grid-template-columns:repeat(auto-fit,minmax(170px,1fr))", "data-testid": "kpis" },
          tile("Mean time to detect", fmtMs(m.mttd_ms), "event received → case opened"),
          tile("Mean time to acknowledge", fmtMs(m.mtta_ms), "approval asked → decided"),
          tile("Mean time to resolve", fmtMs(m.mttr_ms), "case opened → resolved"),
          tile("Hours saved", a.hours_saved == null ? "—" : String(Math.round(a.hours_saved * 10) / 10), a.estimate ? "estimate: minutes saved per run × runs" : null),
          tile("Events · runs", `${m.events ?? 0} · ${m.runs ?? 0}`),
          tile("AI", ai.calls ? `${ai.calls} calls` : "no calls", ai.calls ? `${(ai.tokens || 0).toLocaleString()} tokens · USD ${(ai.cost_usd || 0).toFixed(2)}` : null)),
        h("section", { class: "card flat stack" }, h("h2", null, "Per workflow"),
          wfs.length ? h("div", { class: "tbl-wrap" }, h("table", null,
            h("thead", null, h("tr", null, ["Workflow", "Runs", "Success", "p50", "p90", "Minutes saved"].map((c, i) => h("th", { scope: "col", class: i >= 3 ? "hide-sm" : null }, c)))),
            h("tbody", null, wfs.map((w) => h("tr", null,
              h("td", null, h("a", { href: "#/workflows/" + w.workflow_id }, w.name || w.workflow_id)),
              h("td", null, String(w.runs)),
              h("td", null, w.success_rate == null ? h("span", { class: "b", title: "No run has finished yet" }, w.in_flight ? `${w.in_flight} not finished` : "—") : h("span", { class: "b " + (w.success_rate >= 0.95 ? "ok" : w.success_rate >= 0.8 ? "warn" : "bad") }, Math.round(w.success_rate * 100) + "%"), w.failed ? h("span", { class: "muted", style: "font-size:12px" }, ` ${w.failed} failed`) : null),
              h("td", { class: "hide-sm" }, fmtMs(w.p50_ms)), h("td", { class: "hide-sm" }, fmtMs(w.p90_ms)),
              h("td", { class: "hide-sm" }, w.minutes_saved == null ? h("span", { class: "muted", title: "Set minutes_saved on the workflow to estimate it" }, "not set") : String(Math.round(w.minutes_saved)))))))) :
            h("p", { class: "muted", style: "margin:0" }, "No runs in this period yet.")),
        noiseCard(noise),
        h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "Times are medians and means over finished items in the period. Nothing here is sampled: it is computed from the same records the audit chain covers.")));
  },
};
