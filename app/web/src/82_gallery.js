// ---------- playbook gallery: the server's template catalog (templates/*.json) ----------
// Browse with a readiness checklist, try a template on its own synthetic fixture (a dry run: nothing stored, nothing
// sent), and install it DISABLED bound to a hook. Enabling is refused by the server until the checklist is green.
// The server's `problems` restate its pack and secret lines in other words. Only one that says something new is listed or
// counted, so a missing key is one thing to set up, not two. A message this console does not know is always kept.
function extraProblems(r) {
  const said = new Set([...r.packs.flatMap((p) => (p.loaded ? p.secrets_missing.map((n) => `pack "${p.id}" needs secret ${n}`) : [`pack "${p.id}" is not installed`])),
    ...r.secrets.filter((s) => !s.set).map((s) => `secret ${s.name} is not set`)]);
  return r.problems.filter((p) => !said.has(p));
}
// One entry per thing a person has to do: a secret a pack lists is not counted again on its own line.
function openItems(r) {
  const packs = r.packs.filter((p) => !p.loaded || p.secrets_missing.length);
  const inPack = new Set(packs.flatMap((p) => p.secrets_missing));
  return { packs, secrets: r.secrets.filter((s) => !s.set && !inPack.has(s.name)), problems: extraProblems(r) };
}
// Two lists the server never blocks on, so they are said wherever readiness is, a ready one included: references that
// would read as nothing (an approval question or a request could go out with a blank in it), and conditions that would
// misread a yes or no given what the source has sent. The second leaves nothing blank, so it has its own heading.
const WARNING_LISTS = [
  ["warnings", "readiness-warnings", "Parts of this would come out blank. It can still be turned on."],
  ["condition_warnings", "readiness-condition-warnings", "Conditions that could misread a yes or no. It can still be turned on."],
];
const hasWarnings = (r) => WARNING_LISTS.some(([key]) => r && r[key] && r[key].length);
function readinessWarnings(r) {
  const boxes = WARNING_LISTS.filter(([key]) => r && r[key] && r[key].length).map(([key, id, title]) =>
    h("div", { class: "warnline", "data-testid": id, style: "flex-direction:column;align-items:flex-start;gap:4px" },
      h("b", null, title), r[key].map((t) => h("span", { style: "overflow-wrap:anywhere" }, t))));
  return boxes.length > 1 ? h("div", { class: "stack", style: "gap:8px" }, boxes) : boxes[0] || null;
}
// one element either way: callers place it like any other node
function withWarnings(node, r) {
  const w = readinessWarnings(r);
  return w ? h("div", { class: "stack", style: "gap:8px" }, node, w) : node;
}
function readinessList(r) {
  if (!r) return null;
  const items = [
    ...r.packs.map((p) => [p.loaded && !p.secrets_missing.length, p.loaded ? (p.secrets_missing.length ? `Pack ${p.id}: set secret ${p.secrets_missing.join(", ")}` : `Pack ${p.id} is loaded and configured`) : `Pack ${p.id} is not loaded`]),
    ...r.secrets.filter((s) => s.set || openItems(r).secrets.includes(s)).map((s) => [s.set, s.set ? `Secret ${s.name} is set` : `Set secret ${s.name} (Settings)`]),
    ...extraProblems(r).map((p) => [false, p]),
  ];
  if (!items.length) return withWarnings(h("div", { class: "okline" }, "Nothing to configure: it can run as soon as you enable it."), r);
  return withWarnings(h("ul", { class: "checklist", "aria-label": "Readiness checklist" }, items.map(([ok, t]) => h("li", { class: ok ? "ok" : "todo" }, h("span", { class: "ic", "aria-hidden": "true" }, icon(ok ? "check" : "dot")), h("span", null, t, h("span", { class: "sr-only" }, ok ? " (done)" : " (to do)"))))), r);
}
const readyBadge = (r) => !r ? null : r.ready ? h("span", { class: "b ok" }, icon("check"), "Ready") : h("span", { class: "b warn" }, plural(Object.values(openItems(r)).reduce((n, l) => n + l.length, 0), "thing") + " to set up");

async function tryTemplateModal(t) {
  let full; try { full = await api("GET", "/api/templates/" + t.id); } catch (e) { return fail(e); }
  const sel = h("select", { class: "input", id: "tt-fixture" }, (full.fixtures || []).map((f) => h("option", { value: f.name }, f.name)));
  const ev = h("pre", { class: "code", style: "max-height:180px" });
  const showEv = () => { const f = (full.fixtures || []).find((x) => x.name === sel.value); ev.textContent = pretty(f ? f.event : null); };
  sel.addEventListener("change", showEv); showEv();
  const out = h("div", { class: "stack", role: "status", "aria-live": "polite" });
  modal("Try “" + t.title + "”", h("div", { class: "stack" },
    h("p", { class: "muted", style: "margin:0" }, "Runs the playbook on a synthetic event that ships with it. Every outbound call, pack action and case is simulated; AI steps use the configured provider."),
    h("div", { class: "field" }, h("label", { for: "tt-fixture" }, "Sample event"), sel), h("details", { class: "io" }, h("summary", null, "What the sample contains"), ev),
    h("button", { class: "btn primary", type: "button", id: "tt-run", style: "align-self:flex-start", onclick: async () => {
      out.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "Simulating…"));
      try { const r = await api("POST", `/api/templates/${t.id}/try`, { fixture: sel.value }); out.replaceChildren(...dryRunView(r)); }
      catch (e) { out.replaceChildren(h("ul", { class: "errlist" }, ((e.body && e.body.errors) || [e.message]).map((x) => h("li", null, x)))); }
    } }, icon("run"), "Simulate"), out), { wide: true });
}

// `installed`: a boolean on older servers, the list of installed copies' workflow ids on newer ones
const installedIds = (t) => Array.isArray(t.installed) ? t.installed : t.installed ? [t.id] : [];
function nextCopyId(t) { const have = new Set([...installedIds(t), ...S.workflows.map((w) => w.id)]); if (!have.has(t.id)) return t.id; let n = 2; while (have.has(`${t.id}-${n}`)) n++; return `${t.id}-${n}`; }
// The step from "installed" to "working", for someone who has never opened the builder. It says what each matching event
// will do WITHOUT asking (the approval card's own words, up to the first approval), then leaves the switch to a person.
function firstRunBlock(t, r, close) {
  const box = h("section", { class: "stack", style: "gap:8px", "data-testid": "first-run" });
  const open = h("button", { class: "btn", type: "button", onclick: () => { close(); go("workflows", r.workflow_id); } }, "Open in the builder");
  const tryIt = h("button", { class: "btn", type: "button", onclick: () => tryTemplateModal(t) }, icon("run"), "Try it on a sample (nothing is sent)");
  const ready = r.readiness && r.readiness.ready;
  const draw = () => {
    const w = S.workflows.find((x) => x.id === r.workflow_id);
    const will = w ? consequences(w.workflow.steps, -1) : null;
    const turnOn = h("button", { class: "btn primary", type: "button", id: "ti-on", onclick: async () => {
      turnOn.disabled = true;
      try {
        await enableWorkflow(w, true);
        await refreshCounts();
        add((box.replaceChildren(), box), [h("div", { class: "okline" }, "It is on. Anything its hook receives that matches the trigger now starts it. You can switch it off under Workflows."),
          h("div", { class: "row", style: "justify-content:flex-end" }, open, h("button", { class: "btn primary", type: "button", onclick: () => { close(); go("hooks", r.hook.id); } }, "Watch its hook", icon("arrow")))]);
      } catch (e) { turnOn.disabled = false; if (!e.quiet) fail(e); }
    } }, icon("check"), "Turn it on");
    add((box.replaceChildren(), box), [
      will ? h("div", { class: "consequence", "data-testid": "first-run-will" }, h("div", { class: "lab" }, "Once it is on, each matching event does this"),
        will.map((c) => h("div", { class: "act" }, h("span", { style: c.danger ? "color:var(--c-orange)" : "color:var(--muted)" }, icon(c.ic)), h("div", null, h("b", { style: "display:block" }, c.ic === "approve" && c.t.startsWith("Then asks") ? "Stops here and waits for your approval" : c.t), c.d ? h("span", { class: "muted mono", style: "font-size:12px;overflow-wrap:anywhere" }, c.d) : null)))) : h("div", { class: "warnline" }, "Its steps could not be read. Open it in the builder before turning it on."),
      ready ? null : h("p", { class: "muted", style: "margin:0;font-size:13px" }, "It can be turned on once the checklist above is green."),
      h("div", { class: "row", style: "justify-content:flex-end;flex-wrap:wrap" }, tryIt, open,
        !can("workflows.write") ? null : ready ? (w ? turnOn : null) : h("button", { class: "btn primary", type: "button", onclick: () => { close(); go("settings"); } }, icon("key"), "Open Settings"))]);
  };
  draw();
  return box;
}
function installTemplateModal(t) {
  const NEW = "__new__";
  const hookSel = h("select", { class: "input", id: "ti-hook" }, h("option", { value: NEW }, "A new signed hook for this playbook"), sourceHooks().map((x) => h("option", { value: x.id }, x.name)));
  const wid = h("input", { class: "input mono", id: "ti-id", value: nextCopyId(t), pattern: "[a-z0-9_\\-]{1,64}", required: true });
  const out = h("div", { class: "stack", role: "status", "aria-live": "polite" });
  let close;
  const form = h("form", { class: "stack", onsubmit: async (e) => {
    e.preventDefault();
    try {
      const r = await api("POST", `/api/templates/${t.id}/install`, { workflow_id: wid.value.trim(), ...(hookSel.value === NEW ? {} : { hook_id: hookSel.value }) });
      await refreshCounts();
      form.remove();
      add((out.replaceChildren(), out), [
        h("div", { class: "okline" }, `Installed as “${r.workflow_id}”, switched OFF. Nothing runs until you enable it.`),
        r.hook && r.hook.secret ? h("div", { class: "stack", style: "gap:6px" }, h("div", { class: "warnline" }, icon("key"), "New hook created. Its signing secret is shown once: copy it into the sending tool now."),
          copyBlock(r.hook.secret, "Copy signing secret"), copyBlock(ingressBase() + r.hook.url, "Copy hook URL")) : null,
        h("h3", { style: "margin:4px 0 0;font-size:14px" }, "Before you enable it"), readinessList(r.readiness),
        r.lab && r.lab.length ? h("section", { class: "stack", style: "gap:6px" }, h("h3", { style: "margin:4px 0 0;font-size:14px" }, "Guided lab"), h("ol", { style: "margin:0;padding-left:20px;font-size:13.5px" }, r.lab.map((l) => h("li", null, l)))) : null,
        firstRunBlock(t, r, () => close())]);
    } catch (x) { out.replaceChildren(h("ul", { class: "errlist" }, ((x.body && x.body.errors) || [x.message]).map((m) => h("li", null, m)))); }
  } },
    h("p", { class: "muted", style: "margin:0" }, t.summary),
    h("div", { class: "fieldrow" },
      h("div", { class: "field" }, h("label", { for: "ti-hook" }, "Which hook starts it?"), hookSel),
      h("div", { class: "field" }, h("label", { for: "ti-id" }, "Workflow id"), wid)),
    t.egress_hosts && t.egress_hosts.length ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, "It may reach only: ", h("span", { class: "mono" }, t.egress_hosts.join(", "))) : null,
    h("button", { class: "btn primary", type: "submit", style: "align-self:flex-start" }, icon("plus"), "Install (switched off)"));
  close = modal("Install “" + t.title + "”", h("div", { class: "stack" }, form, out));
}

function galleryView(g) {
  const cats = [...new Set(g.templates.map((t) => t.category))].sort();
  let cat = "";
  const q = h("input", { class: "input", id: "tpl-q", placeholder: "Filter: phishing, okta, T1078, ransomware…", "aria-label": "Filter playbooks" });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Category" });
  const grid = h("div", { class: "grid-cards" });
  const count = h("p", { class: "muted", style: "margin:0;font-size:13px", role: "status" });
  const draw = () => {
    chips.replaceChildren(...["", ...cats].map((c) => h("button", { type: "button", class: "chip", "aria-pressed": c === cat ? "true" : "false", onclick: () => { cat = c; draw(); } }, c || "All")));
    const s = q.value.trim().toLowerCase();
    const list = g.templates.filter((t) => (!cat || t.category === cat) && (!s || [t.title, t.summary, t.id, t.category, ...(t.tags || []), ...(t.attack || []), ...(t.packs || [])].join(" ").toLowerCase().includes(s)));
    count.textContent = `${list.length} of ${plural(g.templates.length, "playbook")}`;
    grid.replaceChildren(...list.map((t) => h("article", { class: "card stack", style: "gap:10px", "data-template": t.id },
      h("div", { class: "row" }, h("span", { class: "b info" }, t.category), readyBadge(t.readiness), installedIds(t).length ? h("span", { class: "b", title: installedIds(t).join(", ") }, installedIds(t).length > 1 ? `installed ×${installedIds(t).length}` : "installed") : null),
      h("b", { style: "font-size:15.5px" }, t.title), h("p", { class: "muted", style: "margin:0;font-size:13.5px" }, t.summary),
      (t.attack || []).length || (t.packs || []).length ? h("div", { class: "row", style: "gap:4px" },
        (t.attack || []).map((a) => h("span", { class: "b mono", title: "MITRE ATT&CK technique" }, a)), (t.packs || []).map((p) => h("span", { class: "b step t-action" }, icon("library"), p))) : null,
      h("div", { class: "row" },
        h("button", { class: "btn sm", type: "button", onclick: () => tryTemplateModal(t) }, icon("run"), "Try", h("span", { class: "sr-only" }, " " + t.title)),
        can("workflows.write") ? h("button", { class: "btn sm primary", type: "button", onclick: () => installTemplateModal(t) }, icon("plus"), "Install", h("span", { class: "sr-only" }, " " + t.title)) : null))));
    if (!list.length) grid.append(h("p", { class: "muted" }, "No playbook matches."));
  };
  q.addEventListener("input", draw); draw();
  return h("section", { class: "stack" },
    h("div", { class: "card-head" }, h("h2", { class: "grow" }, "Playbook gallery"), count),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Tested playbooks with sample events. Try one safely, then install it switched off; it enables only when its checklist is green."),
    q, chips, grid,
    g.errors && g.errors.length ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, plural(g.errors.length, "template") + " failed validation and are hidden.") : null);
}
