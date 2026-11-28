// ---------- people and tokens (EXP-7) ----------
// Users and roles (/api/users), personal API tokens (/api/tokens), and the first-user setup that retires the bootstrap
// token. The server decides every permission; the console only hides what the role cannot do and explains why.
const ROLE_INFO = {
  viewer: "Sees everything, changes nothing.",
  analyst: "Builds workflows, works cases, replays runs. Cannot approve.",
  approver: "Decides approvals and works cases. Cannot edit workflows, so nobody approves their own automation.",
  admin: "Everything, including people, secrets, hooks and audit export.",
};
const PERM_LABEL = {
  read: "Read everything", "cases.write": "Work cases", "runs.replay": "Replay runs", "workflows.write": "Edit workflows", "hooks.write": "Manage hooks",
  "approvals.decide": "Decide approvals", "secrets.write": "Store secrets", "audit.export": "Export the audit chain", "tokens.self": "Mint own tokens", "users.manage": "Manage people",
};
const TTL_DAYS = [[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "1 year"]];

// Bootstrap -> first admin: create the account, sign in with it, and drop the bootstrap token from this tab.
function firstAdminCard() {
  const nm = h("input", { class: "input", id: "fa-name", autocomplete: "username", required: true, pattern: "[a-z0-9][a-z0-9._\\-]{1,39}", placeholder: "alex", maxlength: "40" });
  const pw = h("input", { class: "input", id: "fa-pass", type: "password", autocomplete: "new-password", required: true, minlength: "12" });
  const err = h("p", { role: "alert", style: "margin:0;min-height:1.2em;color:var(--bad);font-size:13px" });
  return h("section", { class: "card stack", style: "border-color:var(--accent)" },
    h("div", { class: "row" }, h("span", { class: "b info" }, icon("shield"), "First-time setup"), h("h2", { style: "margin:0" }, "Create your admin account")),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "You are signed in with the bootstrap token from data\\api.token. It is a break-glass key with every permission and no name on the audit chain. Create a named admin: you will be signed in as that person and the bootstrap token stops working for good."),
    h("form", { class: "stack", onsubmit: async (e) => {
      e.preventDefault(); err.textContent = "";
      // the live feed polls with the bootstrap token, which dies the moment the user exists: stop it first so a poll
      // landing in between cannot bounce this tab to the login screen
      stopLive();
      try {
        await api("POST", "/api/users", { name: nm.value.trim(), role: "admin", password: pw.value });
        const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: nm.value.trim(), password: pw.value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.token) throw new Error("The account was created but sign-in failed. Sign in with it from the login screen.");
        pw.value = "";
        S.token = j.token;
        try { sessionStorage.setItem(TOKEN_KEY, j.token); } catch { /* ignore */ }
        store.set("login.mode", "user");
        const who = nm.value.trim();
        await boot();
        toast("Welcome, " + who, "You are the first admin. The bootstrap token is retired.", "ok", "shield");
      } catch (x) { err.textContent = x.message; if (S.token) startLive(); }
    } },
      h("div", { class: "fieldrow" },
        h("div", { class: "field" }, h("label", { for: "fa-name" }, "Name"), nm, h("span", { class: "hint" }, "Lowercase letters, digits, dot, dash, underscore.")),
        h("div", { class: "field" }, h("label", { for: "fa-pass" }, "Password"), pw, h("span", { class: "hint" }, "At least 12 characters."))),
      err, h("button", { class: "btn primary", type: "submit", style: "align-self:flex-start" }, icon("shield"), "Create admin and sign in")));
}

function peopleCard(users) {
  const nm = h("input", { class: "input", id: "nu-name", required: true, pattern: "[a-z0-9][a-z0-9._\\-]{1,39}", maxlength: "40", placeholder: "sam" });
  const role = h("select", { class: "input", id: "nu-role" }, Object.keys(ROLE_INFO).map((r) => h("option", { value: r, selected: r === "analyst" ? "" : null }, r)));
  const pw = h("input", { class: "input", id: "nu-pass", type: "password", autocomplete: "new-password", minlength: "12", required: true });
  const roleHint = h("span", { class: "hint", id: "nu-role-hint" }, ROLE_INFO.analyst);
  role.addEventListener("change", () => { roleHint.textContent = ROLE_INFO[role.value]; });
  const self = S.me && S.me.name;
  return h("section", { class: "card flat stack" }, h("h2", null, "People"),
    h("div", { class: "tbl-wrap" }, h("table", null,
      h("thead", null, h("tr", null, ["Name", "Role", "Active", "Added"].map((c) => h("th", { scope: "col", class: c === "Added" ? "hide-sm" : null }, c)))),
      h("tbody", null, users.map((u) => h("tr", { "data-user": u.name },
        h("td", null, h("b", null, u.name), u.name === self ? h("span", { class: "muted" }, " (you)") : null),
        h("td", null, h("select", { class: "input", style: "width:auto", "aria-label": "Role of " + u.name, onchange: async (e) => {
          try { await api("PATCH", "/api/users/" + u.id, { role: e.target.value }); toast("Role changed", `${u.name} is now ${e.target.value}. Their tokens follow immediately.`, "ok", "shield"); } catch (x) { fail(x); }
          render(true);
        } }, Object.keys(ROLE_INFO).map((r) => h("option", { value: r, selected: r === u.role ? "" : null }, r)))),
        h("td", null, enableSwitch(!u.disabled, (u.disabled ? "Enable " : "Disable ") + u.name, async (v) => { await api("PATCH", "/api/users/" + u.id, { disabled: !v }); toast(v ? "Enabled" : "Disabled", v ? `${u.name} can sign in again.` : `${u.name} is signed out everywhere and cannot sign in.`, v ? "ok" : "warn", "shield"); })),
        h("td", { class: "hide-sm muted" }, fmtTime(u.created_at))))))),
    h("form", { class: "stack", onsubmit: async (e) => {
      e.preventDefault();
      try { await api("POST", "/api/users", { name: nm.value.trim(), role: role.value, password: pw.value }); toast("Person added", `${nm.value.trim()} can sign in as ${role.value}.`, "ok", "plus"); render(true); } catch (x) { fail(x); }
    } },
      h("h3", { style: "margin:4px 0 0;font-size:14px" }, "Add a person"),
      h("div", { class: "fieldrow" },
        h("div", { class: "field" }, h("label", { for: "nu-name" }, "Name"), nm),
        h("div", { class: "field" }, h("label", { for: "nu-role" }, "Role"), role, roleHint),
        h("div", { class: "field" }, h("label", { for: "nu-pass" }, "Initial password"), pw, h("span", { class: "hint" }, "At least 12 characters. Share it out of band."))),
      h("button", { class: "btn", type: "submit", style: "align-self:flex-start" }, icon("plus"), "Add person")));
}

function showMintedToken(t) {
  modal("Your new API token", h("div", { class: "stack" },
    h("div", { class: "warnline" }, icon("key"), "Copy it now. SANTO stores only its hash, so it will never be shown again."),
    copyBlock(t.token, "Copy token"),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Send it as ", h("span", { class: "mono" }, "Authorization: Bearer <token>"), ". It expires ", fmtTime(t.expires_at), ". Revoke it here any time.")));
}

function tokensCard(tokens) {
  const mine = (S.me && S.me.permissions) || [];
  const nm = h("input", { class: "input", id: "tk-name", required: true, maxlength: "80", placeholder: "siem-forwarder" });
  const ttl = h("select", { class: "input", id: "tk-ttl" }, TTL_DAYS.map(([d, l]) => h("option", { value: d, selected: d === 90 ? "" : null }, l)));
  const boxes = mine.map((p) => h("label", { class: "chip", style: "cursor:pointer" }, h("input", { type: "checkbox", value: p, checked: p === "read", "data-scope": p }), PERM_LABEL[p] || p));
  const now = Date.now();
  const live = tokens.filter((t) => t.kind === "api");
  return h("section", { class: "card flat stack" }, h("h2", null, "Your API tokens"),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "For scripts and other tools. A token can do at most what your role allows, narrowed to the scopes you tick, and it loses power the moment your role does."),
    live.length ? h("div", { class: "tbl-wrap" }, h("table", null,
      h("thead", null, h("tr", null, ["Name", "Scopes", "Expires", "Last used", ""].map((c, i) => h("th", { scope: "col", class: i === 1 || i === 3 ? "hide-sm" : null }, c || h("span", { class: "sr-only" }, "Actions"))))),
      h("tbody", null, live.map((t) => {
        const dead = t.revoked_at || t.expires_at < now;
        return h("tr", { "data-token": t.name },
          h("td", null, h("b", null, t.name), h("div", { class: "mono muted", style: "font-size:12px" }, t.id)),
          h("td", { class: "hide-sm" }, h("div", { class: "chips" }, (t.scopes || []).map((s) => h("span", { class: "b" }, PERM_LABEL[s] || s)))),
          h("td", null, t.revoked_at ? h("span", { class: "b bad" }, "revoked") : t.expires_at < now ? h("span", { class: "b" }, "expired") : h("span", { title: fmtTime(t.expires_at) }, fmtTime(t.expires_at))),
          h("td", { class: "hide-sm muted" }, t.last_used_at ? ago(t.last_used_at) : "never"),
          h("td", null, dead ? null : h("button", { class: "btn sm danger", type: "button", "aria-label": "Revoke " + t.name, onclick: async () => {
            if (!(await confirmDialog("Revoke " + t.name + "?", "Anything using this token is refused from its next request. This cannot be undone.", "Revoke", true))) return;
            try { await api("DELETE", "/api/tokens/" + t.id); toast("Token revoked", t.name + " no longer works.", "ok", "key"); render(true); } catch (x) { fail(x); }
          } }, "Revoke")));
      })))) : h("p", { class: "muted", style: "margin:0" }, "No API tokens yet."),
    h("form", { class: "stack", onsubmit: async (e) => {
      e.preventDefault();
      const scopes = boxes.map((b) => b.querySelector("input")).filter((i) => i.checked).map((i) => i.value);
      if (!scopes.length) return toast("Pick at least one scope", "A token with no scopes could do nothing.", "warn", "key");
      try { const t = await api("POST", "/api/tokens", { name: nm.value.trim(), scopes, ttl_ms: Number(ttl.value) * 86_400_000 }); nm.value = ""; showMintedToken(t); render(true); } catch (x) { fail(x); }
    } },
      h("h3", { style: "margin:4px 0 0;font-size:14px" }, "Mint a token"),
      h("div", { class: "fieldrow" }, h("div", { class: "field" }, h("label", { for: "tk-name" }, "What is it for?"), nm), h("div", { class: "field" }, h("label", { for: "tk-ttl" }, "Expires after"), ttl)),
      h("fieldset", { class: "field", style: "border:0;padding:0;margin:0" }, h("legend", { class: "lbl" }, "Scopes (least privilege: start with read)"), h("div", { class: "chips" }, boxes)),
      h("button", { class: "btn", type: "submit", style: "align-self:flex-start" }, icon("key"), "Mint token")));
}

function rolesCard() {
  const perms = Object.keys(PERM_LABEL), roles = Object.keys(ROLE_INFO);
  const has = { viewer: ["read", "tokens.self"], analyst: ["read", "tokens.self", "cases.write", "runs.replay", "workflows.write"], approver: ["read", "tokens.self", "cases.write", "approvals.decide"], admin: perms };
  return h("section", { class: "card flat stack" }, h("h2", null, "What each role can do"),
    h("div", { class: "tbl-wrap", tabindex: "0", role: "region", "aria-label": "Role permissions table" }, h("table", null,
      h("thead", null, h("tr", null, h("th", { scope: "col" }, "Permission"), roles.map((r) => h("th", { scope: "col", style: "text-align:center" }, r)))),
      h("tbody", null, perms.map((p) => h("tr", null, h("th", { scope: "row", style: "font-weight:600" }, PERM_LABEL[p]),
        roles.map((r) => h("td", { style: "text-align:center" }, has[r].includes(p) ? h("span", { role: "img", "aria-label": "yes", style: "color:var(--ok)" }, icon("check")) : h("span", { role: "img", "aria-label": "no", class: "muted" }, "·")))))))),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Separation of duties: the person who last edited a workflow cannot approve its runs, whatever their role."));
}

ROUTES.access = {
  title: "People and tokens",
  async render() {
    const boot0 = !!(S.me && S.me.bootstrap), noUsers = S.info && S.info.users === false;
    const [users, tokens] = await Promise.all([
      can("users.manage") && !noUsers ? api("GET", "/api/users").catch(() => []) : Promise.resolve([]),
      !boot0 && can("tokens.self") ? api("GET", "/api/tokens").catch(() => null) : Promise.resolve([]),
    ]);
    return h("div", null,
      pageHead("People and tokens", "Who can sign in, what their role lets them do, and the API tokens that act on their behalf. Every change lands on the audit chain."),
      h("div", { class: "board stack" },
        boot0 && noUsers ? firstAdminCard() : null,
        can("users.manage") && users.length ? peopleCard(users) : null,
        !boot0 && can("tokens.self") ? (tokens ? tokensCard(tokens) : notLoaded("Your API tokens")) : null,
        rolesCard()));
  },
};
