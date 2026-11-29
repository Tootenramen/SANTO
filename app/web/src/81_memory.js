// ===== What your team confirmed about this environment (APP-11) =====
// A person picks what kind of thing it is, types its exact name or address and picks a role from the server's list.
// There is no box for a role or a note: nothing free-form can become knowledge. Admins only, the list too (it is a map
// of the network). A confirmed fact stands beside a reading and never changes it.

const SUBJECTS = [["host", "A computer (host name)", "backup-01"], ["account", "An account", "svc_backup"], ["ip", "An IP address", "10.0.0.5"], ["domain", "A domain", "example.com"]];
const FACT_DAYS_MAX = 365;

// The notes the server found for one event. They are drawn outside the answer card: they are not part of the reading.
function memoryNotes(notes) {
  if (!notes || !notes.length) return null;
  return h("section", { class: "card flat stack", "data-testid": "memory-notes", "aria-label": "What your team confirmed", style: "gap:6px" },
    h("b", null, "What your team confirmed"),
    h("ul", { style: "margin:0;padding-left:18px;font-size:13.5px;overflow-wrap:anywhere" }, notes.map((n) => h("li", { "data-note-role": n.role }, n.text))),
    h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "Matched on whole values in common field names. No note does not mean nothing is known."));
}

const rolesFor = (roles, subject) => Object.entries(roles).filter(([, r]) => r.subjects.includes(subject));

const factError = (e) => e.body && e.body.error === "human_session_required"
  ? "Only a signed-in person can do this. An API token or the first-run token cannot: sign in with your own account."
  : (e.body && e.body.detail) || e.message;

// A team can confirm hundreds of things. The card shows a few and finds the rest, so what sits under it stays reachable.
const FACTS_SHOWN = 8;
const factView = { find: "", all: false }; // kept while the page redraws itself
// Every word typed must be somewhere in the name, what it is, or who confirmed it.
function factsMatching(facts, roles, find) {
  const words = String(find || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return facts;
  return facts.filter((f) => {
    const hay = [f.value, roles[f.role] ? roles[f.role].label : f.role, f.confirmed_by].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
function factsCountText(shownCount, matched, total) {
  if (!matched) return `None of the ${total} matches.`;
  const of = matched === total ? `${total}` : `${matched} that match (of ${total})`;
  return shownCount < matched ? `Showing ${shownCount} of ${of}, newest first.` : matched === total ? `All ${total}, newest first.` : `${matched} of ${total} match.`;
}

function memoryCard(data) {
  const head = [h("h2", { id: "memory-h" }, "What your team confirmed"),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Tell SANTO what something here is. Events that name it get a note beside the reading, and important things can move an event into “Do first” on the Briefing. It never changes a verdict or severity, and no model writes it or is given it.")];
  const wrap = (...kids) => h("section", { class: "card flat stack", "data-testid": "memory", "aria-labelledby": "memory-h" }, ...head, ...kids);
  if (!data) return wrap(notLoaded("The confirmed facts"));
  const { facts, roles } = data;
  const roleLabel = (id) => (roles[id] ? roles[id].label : id);
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad);overflow-wrap:anywhere", "data-testid": "memory-error" });
  const person = !(S.me && S.me.bootstrap);

  const value = h("input", { class: "input mono", id: "mem-value", required: true, autocomplete: "off", spellcheck: "false" });
  const role = h("select", { class: "input", id: "mem-role" });
  const subject = h("select", { class: "input", id: "mem-subject", onchange: () => fill() }, SUBJECTS.map(([k, l]) => h("option", { value: k }, l)));
  const days = h("input", { class: "input", id: "mem-days", type: "number", min: "1", max: String(FACT_DAYS_MAX), step: "1", value: String(FACT_DAYS_MAX), required: true });
  const fill = () => {
    role.replaceChildren(...rolesFor(roles, subject.value).map(([id, r]) => h("option", { value: id }, r.label)));
    value.placeholder = SUBJECTS.find(([k]) => k === subject.value)[2];
  };
  fill();

  const confirmFact = async (e) => {
    e.preventDefault(); err.textContent = "";
    const body = { subject: subject.value, value: value.value.trim(), role: role.value, days: Number(days.value) };
    if (!(await confirmDialog("Confirm this?", `You, ${me()}, confirm that ${shown(body.value)} is ${roleLabel(body.role)}. It stands for ${plural(body.days, "day")}, under your name, on the audit chain. Confirm only what you know: an attacker can use this thing too.`, "I confirm this"))) return;
    try {
      const r = await api("POST", "/api/memory", body);
      factView.find = ""; // a search left in the box would hide what was just confirmed
      toast("Confirmed", `${r.fact.value} is ${roleLabel(r.fact.role)}.`, "ok", "check"); render(true);
    } catch (x) { err.textContent = factError(x); }
  };
  const remove = async (f) => {
    err.textContent = "";
    if (!(await confirmDialog("Remove this?", `SANTO will stop saying that ${shown(f.value)} is ${roleLabel(f.role)}. The audit chain keeps who confirmed it and who removed it.`, "Remove", true))) return;
    try { await api("DELETE", "/api/memory/" + encodeURIComponent(f.id)); toast("Removed", f.value, "ok", "trash"); render(true); }
    catch (x) { err.textContent = factError(x); }
  };

  const day = (t) => new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const row = (f) => {
    const expired = f.expires_at <= Date.now();
    return h("li", { "data-fact": f.id }, h("span", null, h("b", { style: "display:block" }, h("span", { class: "mono" }, f.value), " is " + roleLabel(f.role)),
      h("span", { class: "muted", style: "font-size:13px" }, `confirmed by ${f.confirmed_by} on ${day(f.confirmed_at)} · ${expired ? "expired " : "until "}${day(f.expires_at)}`)),
      h("div", { class: "row", style: "gap:8px" }, expired ? h("span", { class: "b warn" }, "expired: not used") : null,
        person ? h("button", { class: "btn sm", type: "button", "aria-label": `Remove: ${f.value} is ${roleLabel(f.role)}`, onclick: () => remove(f) }, icon("trash"), "Remove") : null));
  };
  const rows = h("ul", { class: "light-samples", "data-testid": "memory-list" });
  const count = h("p", { class: "muted", style: "margin:0;font-size:13px", role: "status", "data-testid": "memory-count" });
  const more = h("button", { class: "btn sm", type: "button", style: "align-self:flex-start", "data-testid": "memory-all", onclick: () => { factView.all = !factView.all; draw(); } });
  const find = h("input", { class: "input", id: "mem-find", type: "search", autocomplete: "off", spellcheck: "false", value: factView.find, placeholder: "A name, what it is, or who confirmed it", oninput: (e) => { factView.find = e.target.value; draw(); } });
  const long = facts.length > FACTS_SHOWN;
  const draw = () => {
    const matched = long ? factsMatching(facts, roles, factView.find) : facts;
    const some = long && !factView.all ? matched.slice(0, FACTS_SHOWN) : matched;
    rows.replaceChildren(...some.map(row));
    count.textContent = long ? factsCountText(some.length, matched.length, facts.length) : "";
    more.textContent = factView.all ? "Show fewer" : `Show all ${matched.length}`;
    more.style.display = matched.length <= FACTS_SHOWN ? "none" : ""; // not `hidden`: .btn sets display
  };
  draw();
  const list = !facts.length ? h("p", { class: "muted", style: "margin:0" }, "Nothing confirmed yet. SANTO works without this: it only adds notes.")
    : !long ? rows
    : h("div", { class: "stack" }, h("div", { class: "field" }, h("label", { for: "mem-find" }, "Find a confirmed fact"), find), count, rows, more);

  return wrap(list,
    !person ? h("div", { class: "warnline", "data-testid": "memory-needs-person" }, icon("shield"), h("span", { style: "flex:1;min-width:180px" }, "You are signed in with the first-run token. A fact is a person confirming something, so sign in with your own account to add or remove one."))
      : h("form", { class: "stack", onsubmit: confirmFact },
        h("div", { class: "fieldrow" }, h("div", { class: "field" }, h("label", { for: "mem-subject" }, "What is it?"), subject), h("div", { class: "field" }, h("label", { for: "mem-value" }, "Exact name or address"), value)),
        h("div", { class: "fieldrow" }, h("div", { class: "field" }, h("label", { for: "mem-role" }, "What is it here?"), role), h("div", { class: "field" }, h("label", { for: "mem-days" }, "Stands for (days, 1 to 365)"), days)),
        h("button", { class: "btn", type: "submit", style: "align-self:flex-start", "data-testid": "memory-confirm" }, icon("check"), "Confirm…")),
    err);
}
