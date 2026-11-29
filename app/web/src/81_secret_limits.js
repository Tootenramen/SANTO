// ===== Secret limits: which workflows, poll sources and packs may use a stored secret (admins only) =====
// The server enforces the limit and tells an admin what each one is (names and ids only, never a value).

// "none" (anything may use it), "set" (it has a limit) or "unknown" (the limits could not be read).
function limitState(limits, name) {
  const row = (limits || []).find((r) => r.name === name);
  return !row ? "unknown" : row.scopes ? "set" : "none";
}

const savedKeys = (scopes) => ["workflows", "packs"].flatMap((kind) => ((scopes && scopes[kind]) || []).map((id) => kind + " " + id));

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

// Where the dialog starts. With a saved limit: exactly what it names. With none: whatever uses the secret now.
// A pack the limit names that is not among the choices is added, so saving cannot drop it unseen. A workflow or source
// that no longer exists cannot be sent back (the server refuses it), so it is returned as `gone` and said in words.
function limitStart(choices, scopes) {
  if (!scopes) return { choices, picked: new Set(choices.filter((c) => c.uses).map((c) => c.kind + " " + c.id)), gone: [] };
  const known = new Set(choices.map((c) => c.kind + " " + c.id));
  const extra = (scopes.packs || []).filter((id) => !known.has("packs " + id))
    .map((id) => ({ kind: "packs", id, label: id, note: "pack in the saved limit; no loaded pack of this name reads this secret", uses: false }));
  const all = [...choices, ...extra];
  const here = new Set(all.map((c) => c.kind + " " + c.id));
  const saved = savedKeys(scopes);
  return { choices: all, picked: new Set(saved.filter((k) => here.has(k))), gone: saved.filter((k) => !here.has(k)).map((k) => k.slice(k.indexOf(" ") + 1)) };
}

// What uses the secret and is not ticked. A workflow that reaches it only through an allowed pack never mentions it,
// so it is not in this list.
const limitBreaks = (choices, picked) => choices.filter((c) => c.uses && !picked.has(c.kind + " " + c.id));

// The same, in words. A workflow the saved limit already leaves out is refused now, which is not the same news as one
// that saving would cut off. A pack step runs as the pack AND its workflow, and the server accepts either one: leaving
// a pack out does not break its actions inside a workflow that is ticked.
function limitWarnings(name, lost, scopes) {
  const refused = (c) => !!scopes && !(scopes.workflows || []).includes(c.id);
  const flows = lost.filter((c) => c.kind === "workflows");
  const cut = flows.filter((c) => !refused(c)).map((c) => c.label);
  const already = flows.filter(refused).map((c) => c.label);
  const packs = lost.filter((c) => c.kind === "packs").map((c) => c.label);
  return [
    cut.length ? `These use ${name} and would stop being able to: ${cut.join(", ")}.` : null,
    already.length ? `These use ${name} and the saved limit does not name them: ${already.join(", ")}. Tick them to name them.` : null,
    packs.length ? `These packs read ${name} and are not ticked: ${packs.join(", ")}. Their actions can then use it only inside a workflow that is ticked.` : null,
  ].filter(Boolean);
}

function limitBody(choices, picked) {
  const body = {};
  for (const c of choices) if (picked.has(c.kind + " " + c.id)) (body[c.kind] = body[c.kind] || []).push(c.id);
  return body;
}

// A saved limit in one line, with names where the console knows them. An id it does not know is shown as the id.
function limitSummary(scopes, labels) {
  const names = savedKeys(scopes).map((k) => labels.get(k) || k.slice(k.indexOf(" ") + 1) + (k.startsWith("packs ") ? " pack" : ""));
  if (!names.length) return "Nothing may use it.";
  return "Only: " + names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "") + ".";
}

const LIMIT_BADGE = { none: ["warn", "no limit"], set: ["ok", "limited"], unknown: ["", "limit not known"] };

async function limitFacts() {
  const [workflows, sources, packs] = await Promise.all([api("GET", "/api/workflows"), api("GET", "/api/sources"), api("GET", "/api/packs")]);
  return { workflows, sources, packs: packs.packs || [] };
}

async function secretLimitDialog(name) {
  let facts, limits;
  try {
    // read when the dialog opens, not when the list was drawn: someone else may have changed it since
    [facts, limits] = await Promise.all([limitFacts(), api("GET", "/api/secrets/limits")]);
  } catch (e) { return fail(e); }
  const row = limits.find((r) => r.name === name);
  if (!row) { toast("That secret is gone", name, "bad", "alert"); return render(true); }
  const scopes = row.scopes || null;
  const { choices, picked, gone } = limitStart(limitChoices(name, facts.workflows, facts.sources, facts.packs), scopes);
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad);overflow-wrap:anywhere", "data-testid": "limit-error" });
  const warn = h("div", { role: "status", "data-testid": "limit-breaks" });
  const draw = () => {
    const lost = limitBreaks(choices, picked);
    warn.replaceChildren();
    add(warn, limitWarnings(name, lost, scopes).map((words) => h("div", { class: "warnline", style: "margin-bottom:6px" }, icon("alert"), h("span", { style: "flex:1;min-width:180px" }, words))));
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
      h("span", { style: "min-width:0;overflow-wrap:anywhere" }, h("b", null, c.label), h("span", { class: "muted", style: "display:block;font-size:12.5px" }, c.note + (c.uses && c.kind === "workflows" ? " · uses this secret" : "")))));
  });
  draw();
  close = modal("Limit " + name, h("div", { class: "stack" },
    h("p", { style: "margin:0" }, "Only what you tick can use this secret. " + (scopes ? "The ticks show the saved limit." : "What uses it now is already ticked.")),
    scopes ? null : h("p", { class: "muted", style: "margin:0;font-size:13px" }, "It has no limit now: every workflow and pack can use it."),
    gone.length ? h("div", { class: "warnline", "data-testid": "limit-gone" }, icon("alert"), h("span", { style: "flex:1;min-width:180px;overflow-wrap:anywhere" }, `The saved limit also names what no longer exists: ${gone.join(", ")}. Saving drops it.`)) : null,
    rows.length ? h("ul", { style: "list-style:none;margin:0;padding:0;display:grid;gap:10px;max-height:40vh;overflow:auto" }, rows) : h("p", { class: "muted", style: "margin:0" }, "There is no workflow, poll source or pack that could be named yet."),
    warn, err,
    h("div", { class: "row", style: "justify-content:flex-end" },
      !scopes ? null : h("button", { class: "btn danger", type: "button", "data-testid": "limit-clear", onclick: () => send({ clear: true }, "Limit removed") }, "Remove the limit"),
      h("button", { class: "btn primary", type: "button", "data-testid": "limit-save", disabled: !rows.length, onclick: save }, "Save limit"))));
}

// The stored secrets, by name. An admin also sees each one's limit, and can change it. `facts` only lends names to the
// ids in a limit.
function secretList(names, limits, facts) {
  if (!names.length) return h("p", { class: "muted", style: "margin:0" }, "No secrets yet.");
  if (!can("users.manage")) return h("div", { class: "chips" }, names.map((n) => h("span", { class: "b" }, icon("key"), n)));
  const named = facts ? limitChoices("", facts.workflows, facts.sources, []).map((c) => [c.kind + " " + c.id, c.label]).concat(facts.packs.map((k) => ["packs " + k.id, (k.name || k.id) + " pack"])) : [];
  const labels = new Map(named);
  return h("ul", { class: "light-samples", "data-testid": "secret-list" }, names.map((n) => {
    const state = limitState(limits, n), [tone, words] = LIMIT_BADGE[state];
    return h("li", { "data-secret": n, style: "align-items:center" }, h("span", { style: "min-width:0;overflow-wrap:anywhere" }, h("b", { class: "mono" }, n),
      state === "set" ? h("span", { class: "muted", style: "display:block;font-size:12.5px", "data-testid": "limit-summary" }, limitSummary(limits.find((r) => r.name === n).scopes, labels)) : null),
      h("div", { class: "row", style: "gap:8px" }, h("span", { class: "b " + tone }, words),
        h("button", { class: "btn sm", type: "button", "aria-label": "Set the limit for " + n, onclick: () => secretLimitDialog(n) }, "Limit…")));
  }));
}
