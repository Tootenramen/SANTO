// ---------- agent gate console (SANTO-EXP-2): what CELIA decided, which grants are live, whether the log still verifies ----------
// Read views: GET /api/celia/decisions|grants|lint, GET /api/celia/audit/verify. Writes: POST /api/celia/grants (+ /revoke), human
// session only (the bootstrap token and API tokens get 403, so the console hides the buttons and says why). Everything is text.
const DECISION_TONE = { allow: "ok", deny: "bad", confirm: "warn" };
const GRANT_TONE = { active: "ok", revoked: "bad", expired: "", used_up: "" };
const GRANT_LABEL = { active: "Active", revoked: "Revoked", expired: "Expired", used_up: "Used up" };
const isHuman = () => !!(S.me && !S.me.bootstrap && can("approvals.decide"));
const leftText = (ms) => ms <= 0 ? "expired" : ms < 60_000 ? Math.ceil(ms / 1000) + " s left" : ms < 3_600_000 ? Math.ceil(ms / 60_000) + " min left" : (ms / 3_600_000).toFixed(1) + " h left";

function verifyCard(v) {
  // Verifying needs audit.export (admins). Any other outcome than a clear "not ok" answer is "could not check", never a false alarm.
  if (v && v.unchecked) return h("section", { class: "card flat stack", "data-celia-verify": "" },
    h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Gate log"), h("span", { class: "b" }, icon("key"), "Not checked")),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, v.unchecked === 403 ? "Verifying the gate log needs the audit export permission, which your role does not have. Ask an admin to check it." : "The check could not be run just now. Reload to try again."));
  const ok = v && v.ok;
  return h("section", { class: "card flat stack", "data-celia-verify": "" },
    h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Gate log"),
      h("span", { class: "b " + (ok ? "ok" : "bad") }, icon(ok ? "check" : "x"), ok ? "Chain verified" : "Chain broken")),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, ok
      ? `${v.count ?? 0} ${v.count === 1 ? "entry" : "entries"} checked, each linked to the one before it. Head ${String(v.head || "").slice(0, 12)}…`
      : "The gate log fails its own check: something was edited or removed. Treat every decision below as unproven until you know why."));
}

// A request that failed is not an empty answer: "no warnings" or "no grants" is only said when the gate said it.
const notLoaded = (what) => h("p", { class: "warnline", style: "margin:0" }, icon("x"), `${what} could not be loaded. That does not mean there are none. Reload to try again.`);

function lintCard(findings) {
  return h("section", { class: "card flat stack", "data-celia-lint": "" }, h("h2", null, "Policy review"),
    !findings ? notLoaded("The policy warnings") : findings.length ? h("div", { class: "stack", style: "gap:6px" },
      h("p", { class: "muted", style: "margin:0;font-size:13px" }, `${plural(findings.length, "thing")} worth a look in the policy. The gate still enforces it exactly as written.`),
      h("ul", { style: "margin:0;padding-left:18px" }, findings.map((f) => h("li", null, h("span", { class: "b warn" }, f.id), " ", f.message))))
    : h("p", { class: "muted", style: "margin:0" }, "No warnings. No rule is shadowed, no allow is wide open, and every approver role is held by someone."));
}

function issueGrantModal(done) {
  const f = (id, label, val, hint) => h("div", { class: "field" }, h("label", { for: id }, label), h("input", { class: "input", id, required: true, value: val ?? "", maxlength: "200", autocomplete: "off" }), hint ? h("span", { class: "hint" }, hint) : null);
  const prop = f("gr-proposer", "Who may ask", "ana", "The agent or person named on the request.");
  const exec = f("gr-executor", "Who will do it", "", "The service that carries it out.");
  const act = f("gr-action", "Action", "", "For example host.isolate. One action, not a pattern.");
  const res = f("gr-resource", "Resource", "", "For example hosts/web-1.");
  const ttl = h("select", { class: "input", id: "gr-ttl" }, [[300_000, "5 minutes"], [900_000, "15 minutes"], [3_600_000, "1 hour"]].map(([v, l]) => h("option", { value: v, selected: v === 900_000 ? "" : null }, l)));
  const uses = h("input", { class: "input", id: "gr-uses", type: "number", min: "1", max: "100", value: "1" });
  const err = h("p", { role: "alert", style: "margin:0;min-height:1.2em;color:var(--bad);font-size:13px" });
  const q = (el) => el.querySelector("input").value.trim();
  let close;
  close = modal("Issue a grant", h("form", { class: "stack", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const body = { proposer: q(prop), executor: q(exec), resource: q(res), ttl_ms: Number(ttl.value), max_uses: Number(uses.value) };
    body.action = q(act);
    const when = ttl.options[ttl.selectedIndex].text;
    // the confirm names the exact scope and expiry: a grant is a standing yes, so it is said out loud before it exists
    if (!(await confirmDialog("Allow this?", `${body.proposer} may ask ${body.executor} to ${body.action} on ${body.resource}, ${plural(body.max_uses, "time")} at most, within ${when}. It is recorded under your name and you can revoke it here at any time.`, "Issue grant"))) return;
    try { await api("POST", "/api/celia/grants", body); close(); toast("Grant issued", `${body.action} on ${body.resource}, ${when}.`, "ok", "shield"); done(); } catch (x) { err.textContent = x.message || String(x); }
  } },
    h("div", { class: "fieldrow" }, prop, exec), h("div", { class: "fieldrow" }, act, res),
    h("div", { class: "fieldrow" }, h("div", { class: "field" }, h("label", { for: "gr-ttl" }, "Expires after"), ttl), h("div", { class: "field" }, h("label", { for: "gr-uses" }, "Uses"), uses, h("span", { class: "hint" }, "Single use unless you raise it."))),
    err, h("button", { class: "btn primary", type: "submit", style: "align-self:flex-start" }, icon("shield"), "Review and issue")));
}

function grantsCard(grants, human, refresh) {
  const now = Date.now();
  return h("section", { class: "card flat stack", "data-celia-grants": "" },
    h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Grants"), h("span", { style: "flex:1" }),
      human ? h("button", { class: "btn", type: "button", id: "gr-new", onclick: () => issueGrantModal(refresh) }, icon("plus"), "Issue a grant") : null),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "A grant is a named person's yes for one specific thing, with an end time. Without a live grant, anything the policy holds for confirmation is refused."),
    !human ? h("p", { class: "warnline", style: "margin:0" }, icon("key"), S.me && S.me.bootstrap ? "The bootstrap token cannot issue or revoke grants: a grant needs a named person. Create an account under People and sign in." : "Your role cannot issue or revoke grants.") : null,
    !grants ? notLoaded("Grants") : grants.length ? h("div", { class: "tbl-wrap", tabindex: "0", role: "region", "aria-label": "Grants" }, h("table", null,
      h("thead", null, h("tr", null, ["Scope", "Who", "Status", "Uses", "Expires"].map((c, i) => h("th", { scope: "col", class: i === 1 || i === 3 ? "hide-sm" : null }, c)))),
      h("tbody", null, grants.map((g) => h("tr", { "data-grant": g.id },
        h("td", null, h("b", null, g.action), h("div", { class: "mono muted", style: "font-size:12px" }, g.resource)),
        h("td", { class: "hide-sm" }, `${g.proposer} → ${g.executor}`, h("div", { class: "muted", style: "font-size:12px" }, "approved by " + (g.approver || "unknown"))),
        h("td", null, h("span", { class: "b " + (GRANT_TONE[g.status] || "") }, GRANT_LABEL[g.status] || g.status)),
        h("td", { class: "hide-sm" }, `${g.uses} of ${g.max_uses}`),
        // Revoke sits in the Expires cell so it stays on screen at 375px (the wide columns hide there)
        h("td", { title: fmtTime(g.expires_at) }, h("div", null, g.status === "active" ? leftText(g.expires_at - now) : fmtTime(g.expires_at)),
          human && g.status === "active" ? h("button", { class: "btn sm danger", type: "button", style: "margin-top:6px", onclick: async () => {
            if (!(await confirmDialog("Revoke this grant?", `${g.proposer} will no longer be able to ${g.action} on ${g.resource}. Takes effect on the next request.`, "Revoke", true))) return;
            try { await api("POST", `/api/celia/grants/${g.id}/revoke`, {}); toast("Grant revoked", `${g.action} on ${g.resource}.`, "ok", "shield"); refresh(); } catch (x) { fail(x); }
          } }, "Revoke", h("span", { class: "sr-only" }, ` ${g.action} on ${g.resource}`)) : null),
        ))))) :
      h("p", { class: "muted", style: "margin:0" }, "No grants yet."));
}

function decisionsCard(ds) {
  return h("section", { class: "card flat stack", "data-celia-decisions": "" }, h("h2", null, "Recent decisions"),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Every request the gate has judged, newest first, with the rule that decided it. Allow means the caller may act through its own audited path; the gate never acts itself."),
    !ds ? notLoaded("Decisions") : ds.length ? h("div", { class: "tbl-wrap", tabindex: "0", role: "region", "aria-label": "Recent decisions" }, h("table", null,
      h("thead", null, h("tr", null, ["When", "Decision", "Request", "Rule", "Why"].map((c, i) => h("th", { scope: "col", class: i === 4 ? "hide-sm" : null }, c)))),
      h("tbody", null, ds.map((d) => h("tr", null,
        h("td", { title: fmtTime(d.ts) }, ago(d.ts)),
        h("td", null, h("span", { class: "b " + (DECISION_TONE[d.decision] || "") }, d.decision || "unknown")),
        h("td", null, h("b", null, d.action || "?"), h("div", { class: "mono muted", style: "font-size:12px" }, `${d.proposer} on ${d.resource || "?"}${d.grant_id ? " · grant " + d.grant_id : ""}`)),
        h("td", { class: "mono" }, d.rule || "default"),
        h("td", { class: "hide-sm muted" }, d.reason || ""))))))
      : h("p", { class: "muted", style: "margin:0" }, "No decisions yet. They appear here the first time an agent asks the gate for something."));
}

ROUTES.celia = {
  title: "Agent gate", live: true,
  async render() {
    const human = isHuman(), sees = can("cases.write"); // the server keeps what agents asked for from viewers
    const [ds, grants, lint, ver] = await Promise.all([
      sees ? api("GET", "/api/celia/decisions?limit=50").catch(() => null) : null,
      sees ? api("GET", "/api/celia/grants").catch(() => null) : null,
      sees ? api("GET", "/api/celia/lint").catch(() => null) : null,
      !can("audit.export") ? Promise.resolve({ unchecked: 403 }) : api("GET", "/api/celia/audit/verify").catch((e) => ({ unchecked: e && e.status ? e.status : 1 })),
    ]);
    return h("div", null,
      pageHead("Agent gate", "CELIA decides whether an AI agent may do something. This is its record: what it allowed, refused or held for a person, and the grants a person has issued."),
      h("div", { class: "board stack" }, verifyCard(ver), !sees ? h("p", { class: "warnline", style: "margin:0", "data-testid": "gate-not-yours" }, icon("key"), h("span", { style: "flex:1;min-width:0" }, "Your role does not see what agents asked for: the policy review, grants and decisions are for analysts, approvers and admins. This is not the same as there being none."))
        : [lintCard(Array.isArray(lint) ? lint : null), grantsCard(Array.isArray(grants) ? grants : null, human, () => render(true)), decisionsCard(Array.isArray(ds) ? ds : null)]));
  },
};
