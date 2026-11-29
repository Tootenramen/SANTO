// ===== Secret limits: which workflows, poll sources and packs may use a stored secret (admins only) =====
// The server enforces the limit. It does not send the console WHAT a limit is: only the security check says which
// secrets have none. So the dialog never claims to show a saved limit, and says that saving replaces whatever is there.

const NO_LIMIT_FINDING = "secrets.unscoped";

// "none" (anything may use it), "set" (it has a limit) or "unknown" (the security check could not say).
function limitState(posture, name) {
  if (!posture || !(posture.checked || []).includes("secrets.scopes") || (posture.skipped || []).some((x) => x.id === "secrets.scopes")) return "unknown";
  const f = (posture.findings || []).find((x) => x.id === NO_LIMIT_FINDING);
  return f && (f.subjects || []).includes(name) ? "none" : "set";
}

// Does this text use secrets.NAME? A name that only starts the same (EDR_TOKEN_OLD for EDR_TOKEN) is another secret.
function mentionsSecret(value, name) {
  if (typeof value === "string") {
    return new RegExp("\\bsecrets\\s*(?:\\.\\s*" + name + "(?![A-Za-z0-9_])|\\[\\s*[\"']" + name + "[\"']\\s*\\])").test(value);
  }
  return !!value && typeof value === "object" && Object.values(value).some((v) => mentionsSecret(v, name));
}

// Everything a limit can name. `uses` means it refers to the secret now, so leaving it out would break it. A pack is
// listed only when it declares the secret: it cannot read any other.
function limitChoices(name, workflows, sources, packs) {
  return [
    ...workflows.map((w) => ({ kind: "workflows", id: w.id, label: (w.workflow && w.workflow.name) || w.id, note: "workflow", uses: mentionsSecret(w.workflow, name) })),
    ...sources.map((s) => ({ kind: "workflows", id: "source:" + s.id, label: (s.def && s.def.name) || s.id, note: "poll source", uses: mentionsSecret(s.def, name) })),
    ...packs.filter((k) => (k.secrets || []).includes(name)).map((k) => ({ kind: "packs", id: k.id, label: k.name || k.id, note: "pack: any workflow that uses it can then use this secret through it", uses: true })),
  ];
}

// What would stop working: things that use the secret and are not allowed. A workflow that reaches it only through an
// allowed pack never mentions it, so it is not in this list.
const limitBreaks = (choices, picked) => choices.filter((c) => c.uses && !picked.has(c.kind + " " + c.id));

// The same, in words. A pack step runs as the pack AND its workflow, and the server accepts either one: leaving a pack
// out does not break its actions inside a workflow that is ticked.
function limitWarnings(name, lost) {
  const named = lost.filter((c) => c.kind === "workflows").map((c) => c.label);
  const packs = lost.filter((c) => c.kind === "packs").map((c) => c.label);
  return [
    named.length ? `These use ${name} and would stop being able to: ${named.join(", ")}.` : null,
    packs.length ? `These packs read ${name} and are not ticked: ${packs.join(", ")}. Their actions can then use it only inside a workflow that is ticked.` : null,
  ].filter(Boolean);
}

function limitBody(choices, picked) {
  const body = {};
  for (const c of choices) if (picked.has(c.kind + " " + c.id)) (body[c.kind] = body[c.kind] || []).push(c.id);
  return body;
}

const LIMIT_BADGE = { none: ["warn", "no limit"], set: ["ok", "limited"], unknown: ["", "limit not known"] };

async function secretLimitDialog(name, state) {
  let workflows, sources, packs;
  try {
    [workflows, sources, packs] = await Promise.all([api("GET", "/api/workflows"), api("GET", "/api/sources"), api("GET", "/api/packs")]);
  } catch (e) { return fail(e); }
  const choices = limitChoices(name, workflows, sources, packs.packs || []);
  const picked = new Set(choices.filter((c) => c.uses).map((c) => c.kind + " " + c.id));
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad);overflow-wrap:anywhere", "data-testid": "limit-error" });
  const warn = h("div", { role: "status", "data-testid": "limit-breaks" });
  const draw = () => {
    const lost = limitBreaks(choices, picked);
    warn.replaceChildren();
    add(warn, limitWarnings(name, lost).map((words) => h("div", { class: "warnline", style: "margin-bottom:6px" }, icon("alert"), h("span", { style: "flex:1;min-width:180px" }, words))));
  };
  let close;
  const send = async (body, done) => {
    err.textContent = "";
    try {
      await api("POST", `/api/secrets/${encodeURIComponent(name)}/scopes`, body);
      close(); toast(done, name, "ok", "key"); render(true);
    } catch (e) { err.textContent = (e.body && e.body.detail) || e.message; }
  };
  const save = () => {
    if (!picked.size) { err.textContent = "Choose at least one, or remove the limit."; return; }
    send(limitBody(choices, picked), "Limit saved");
  };
  const rows = choices.map((c, n) => {
    const key = c.kind + " " + c.id;
    const box = h("input", { type: "checkbox", id: "lim-" + n, "data-limit": c.id, checked: picked.has(key), onchange: (e) => { if (e.target.checked) picked.add(key); else picked.delete(key); err.textContent = ""; draw(); } });
    return h("li", null, h("label", { class: "row", style: "gap:10px;flex-wrap:nowrap;align-items:flex-start;cursor:pointer" }, box,
      h("span", { style: "min-width:0;overflow-wrap:anywhere" }, h("b", null, c.label), h("span", { class: "muted", style: "display:block;font-size:12.5px" }, c.note + (c.uses && c.kind === "workflows" ? " · uses this secret now" : "")))));
  });
  draw();
  close = modal("Limit " + name, h("div", { class: "stack" },
    h("p", { style: "margin:0" }, "Only what you tick can use this secret. What uses it now is already ticked."),
    state === "none" ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, "It has no limit now: every workflow and pack can use it.")
      : h("div", { class: "warnline", "data-testid": "limit-replaces" }, icon("alert"), h("span", { style: "flex:1;min-width:180px" }, (state === "set" ? "It already has a limit, and SANTO does not show the console what it is." : "Whether it has a limit now could not be checked.") + " Saving replaces it with what is ticked here.")),
    rows.length ? h("ul", { style: "list-style:none;margin:0;padding:0;display:grid;gap:10px;max-height:40vh;overflow:auto" }, rows) : h("p", { class: "muted", style: "margin:0" }, "There is no workflow, poll source or pack that could be named yet."),
    warn, err,
    h("div", { class: "row", style: "justify-content:flex-end" },
      state === "none" ? null : h("button", { class: "btn danger", type: "button", "data-testid": "limit-clear", onclick: () => send({ clear: true }, "Limit removed") }, "Remove the limit"),
      h("button", { class: "btn primary", type: "button", "data-testid": "limit-save", disabled: !rows.length, onclick: save }, "Save limit"))));
}

// The stored secrets, by name. An admin also sees which have no limit, and can set one.
function secretList(names, posture) {
  if (!names.length) return h("p", { class: "muted", style: "margin:0" }, "No secrets yet.");
  if (!can("users.manage")) return h("div", { class: "chips" }, names.map((n) => h("span", { class: "b" }, icon("key"), n)));
  return h("ul", { class: "light-samples", "data-testid": "secret-list" }, names.map((n) => {
    const state = limitState(posture, n), [tone, words] = LIMIT_BADGE[state];
    return h("li", { "data-secret": n, style: "align-items:center" }, h("span", null, h("b", { class: "mono" }, n)),
      h("div", { class: "row", style: "gap:8px" }, h("span", { class: "b " + tone }, words),
        h("button", { class: "btn sm", type: "button", "aria-label": "Set the limit for " + n, onclick: () => secretLimitDialog(n, state) }, "Limit…")));
  }));
}
