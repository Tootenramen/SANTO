// ---------- POWER: say it, watch it get built, test it, review it, and only then switch it on ----------
// FR33 Bible P1/P4/P5/P6/P8 (Desktop\FR33_Mockups\FR33_BIBLE.md). One conversation, one workspace. It drives routes that already
// exist and adds no new server surface: POST /api/ai/draft-workflow (saved SWITCHED OFF), POST /api/workflows/dry-run (nothing
// sent, nothing stored), PATCH /api/workflows/:id (enable, readiness-checked by the server). The guardrail is never skipped here:
// the Enable button stays locked until the draft has been tested on a real event AND the person ticks "I've reviewed it".
// A follow-up message re-drafts from the combined request (there is no edit-in-place endpoint yet); the Diff tab shows what moved.

/** Line diff (LCS) of two texts: [["+"|"-"|" ", line], ...]. Pure; the e2e pins it. */
function lineDiff(a, b) {
  const x = String(a).split("\n"), y = String(b).split("\n"), n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push([" ", x[i]]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push(["-", x[i++]]);
    else out.push(["+", y[j++]]);
  }
  while (i < n) out.push(["-", x[i++]]);
  while (j < m) out.push(["+", y[j++]]);
  return out;
}

const POWER_EXAMPLES = [
  "When a critical alert arrives, summarize it with AI, have a human review it, then open a high case.",
  "If severity is high, open a case and notify the team in chat after a human approves.",
  "Triage every new event with AI and send a summary to our webhook once someone approves it.",
];
const POWER = { hook: "", msgs: [], req: "", cur: null, prev: null, tab: "steps", dry: null, tested: false, reviewed: false, live: false, busy: false };

ROUTES.power = {
  title: "POWER",
  async render() {
    await refreshCounts();
    if (!POWER.hook || !sourceHooks().some((x) => x.id === POWER.hook)) POWER.hook = sourceHooks().length ? sourceHooks()[0].id : "";
    // a list that failed to load is not an empty one: never tell someone with sources to go and connect one
    if (!sourceHooks().length && S.countsFailed) return h("div", null, pageHead("POWER", "Describe an automation in plain words."), h("div", { class: "board" }, notLoaded("Your hooks")));
    if (!sourceHooks().length) return h("div", null, pageHead("POWER", "Describe an automation in plain words."),
      h("div", { class: "board" }, empty("hook", "Connect a source first", "POWER builds from the real fields of the events a hook has received. Create a hook and send it one event.", h("button", { class: "btn primary", type: "button", onclick: () => go("hooks") }, "Go to Hooks"))));
    return powerView();
  },
};

function powerView() {
  const chat = h("div", { class: "pw-thread", id: "pw-thread", role: "log", tabindex: "0", "aria-live": "polite", "aria-label": "Conversation with POWER" });
  const work = h("div", { class: "stack", id: "pw-work" });
  const input = h("textarea", { class: "input", id: "pw-in", rows: "3", maxlength: "1500", placeholder: POWER.cur ? "Ask for a change, e.g. “also open a case”" : "Describe what should happen, in your own words." });
  const hookSel = h("select", { class: "input", id: "pw-hook", "aria-label": "Which events" }, sourceHooks().map((x) => h("option", { value: x.id, selected: x.id === POWER.hook }, x.name)));
  hookSel.addEventListener("change", () => { POWER.hook = hookSel.value; });

  const say = (who, ...kids) => { POWER.msgs.push([who, kids]); paintChat(); };
  function paintChat() {
    chat.replaceChildren(...(POWER.msgs.length ? POWER.msgs.map(([who, kids]) => h("div", { class: "pw-msg " + who }, h("span", { class: "pw-who" }, who === "you" ? "You" : "POWER"), h("div", null, kids))) :
      [h("div", { class: "pw-msg power" }, h("span", { class: "pw-who" }, "POWER"), h("div", null, "Tell me what you want automated. I'll read the fields your events really have, build it, and show you everything before anything goes live. Nothing I draft can run until you test it and approve it."))]));
    chat.scrollTop = chat.scrollHeight;
  }

  async function ask(text) {
    text = text.trim();
    if (!text || POWER.busy) return;
    const follow = !!POWER.cur;
    const full = follow ? `${POWER.req}. Also: ${text}`.slice(0, 2000) : text;
    POWER.busy = true; say("you", text); input.value = "";
    say("power", "Reading the fields your events really have…");
    try {
      const r = await api("POST", "/api/ai/draft-workflow", { text: full, hook_id: POWER.hook });
      POWER.prev = POWER.cur ? pretty(POWER.cur.workflow) : null;
      POWER.req = full; POWER.cur = r; POWER.dry = null; POWER.tested = false; POWER.reviewed = false; POWER.live = false; POWER.tab = "steps";
      POWER.msgs.pop();
      say("power", `${follow ? "Re-drafted with your change. " : ""}Drafted “${r.workflow.name}”: ${plural(r.workflow.steps.length, "step")}, written by ${r.source === "model" ? "the AI model" : "the offline drafter"}. It is saved switched OFF.`,
        r.notes && r.notes.length ? h("ul", { class: "pw-notes" }, r.notes.map((n) => h("li", null, n))) : null,
        h("div", { class: "muted", style: "margin-top:6px" }, "Next: test it on a real event, read the steps, then approve it."));
      await refreshCounts();
    } catch (e) {
      POWER.msgs.pop();
      say("power", h("span", { style: "color:var(--bad)" }, ((e.body && e.body.errors) || [e.body && e.body.error, e.message]).filter(Boolean).join(" · ")));
    }
    POWER.busy = false; paintWork();
  }

  async function testIt() {
    const w = POWER.cur.workflow;
    let events; try { events = await api("GET", "/api/events?hook=" + encodeURIComponent(POWER.hook) + "&limit=20"); } catch (e) { return fail(e); }
    const list = Array.isArray(events) ? events : events.events || [];
    if (!list.length) { POWER.dry = { none: true }; paintWork(); return; }
    try { POWER.dry = await api("POST", "/api/workflows/dry-run", { workflow_id: w.id, event_id: list[0].id }); POWER.dry.event_id = list[0].id; POWER.tested = POWER.dry.outcome === "succeeded" || POWER.dry.outcome === "would_wait"; }
    catch (e) { POWER.dry = { err: ((e.body && e.body.errors) || [e.message]).join(" · ") }; POWER.tested = false; }
    POWER.tab = "test"; paintWork();
  }

  async function enable() {
    try {
      // the same gate as the Workflows page: every place an AI draft can send data, as saved on the server right now
      const saved = (await api("GET", "/api/workflows")).find((x) => x.id === POWER.cur.workflow.id);
      if (!saved || !(await reviewDestinations(saved))) return;
      await api("PATCH", "/api/workflows/" + POWER.cur.workflow.id, { enabled: true });
      POWER.live = true; await refreshCounts();
      say("power", "It's live, and it's yours: the workflow is in your list, every run goes into the audit chain, and you can switch it off at any time.");
    } catch (e) {
      const rd = e.body && e.body.readiness;
      say("power", h("span", { style: "color:var(--bad)" }, "The server did not enable it: " + ((e.body && e.body.error) || e.message)), rd ? readinessList(rd) : null);
    }
    paintWork();
  }

  function stepsTab(w) {
    return h("ol", { class: "timeline" }, w.steps.map((s, i) => h("li", { class: "tl" },
      h("span", { class: "ic", "aria-hidden": "true" }, icon((STEP_META[s.type] || { ic: "dot" }).ic)),
      h("div", { class: "body" }, h("div", { class: "row" }, h("b", null, `${i + 1}. ${(STEP_META[s.type] || { label: s.type }).label}`), h("span", { class: "mono muted", style: "font-size:12px" }, s.id)),
        s.type === "approval" ? h("div", { class: "why" }, "A person must say yes here.") : null,
        aiSources(s).length ? h("div", { class: "why" }, "AI output is untrusted. It cannot reach an action without an approval after it.") : null,
        h("details", { class: "io" }, h("summary", null, "Settings"), h("pre", { class: "code" }, pretty(s)))))));
  }
  function diffTab() {
    const cur = pretty(POWER.cur.workflow), rows = lineDiff(POWER.prev || "", cur).filter((r) => POWER.prev !== null || r[1] !== "");
    return h("div", { class: "stack" }, h("p", { class: "muted", style: "margin:0" }, POWER.prev ? "Changes since the previous draft:" : "First draft: everything is new."),
      h("pre", { class: "code pw-diff", "aria-label": "Diff" }, rows.map(([k, t]) => h("span", { class: "d" + (k === "+" ? " add" : k === "-" ? " del" : "") }, `${k} ${t}\n`))));
  }
  function testTab() {
    const d = POWER.dry;
    if (!d) return h("p", { class: "muted", style: "margin:0" }, "Not tested yet. Press “Test on a real event”: nothing is sent and nothing is stored.");
    if (d.none) return h("div", { class: "warnline" }, icon("alert"), "This hook has no events yet, so there is nothing real to test on. Send it one event and try again.");
    if (d.err) return h("ul", { class: "errlist" }, h("li", null, d.err));
    return h("div", { class: "stack" }, h("div", { class: "muted", style: "font-size:12.5px" }, "Tested on event ", h("span", { class: "mono" }, d.event_id)), ...dryRunView(d));
  }

  function paintWork() {
    const c = POWER.cur;
    if (!c) { work.replaceChildren(h("section", { class: "card flat stack", "aria-label": "Workspace" }, h("h2", { style: "margin:0" }, "Nothing built yet"), h("p", { class: "muted", style: "margin:0" }, "Your automation appears here: steps, the file, the diff, and a safe test."))); return; }
    const w = c.workflow, tabs = [["steps", "Steps"], ["file", "File"], ["diff", "Diff"], ["test", "Test"]];
    const body = POWER.tab === "file" ? h("pre", { class: "code", "aria-label": "Workflow file" }, pretty(w)) : POWER.tab === "diff" ? diffTab() : POWER.tab === "test" ? testTab() : stepsTab(w);
    const tabBar = h("div", { class: "pw-tabs", role: "tablist", "aria-label": "Workspace views" }, tabs.map(([k, l]) => h("button", { class: "pw-tab", type: "button", role: "tab", id: "pw-tab-" + k, "aria-selected": POWER.tab === k ? "true" : "false", onclick: () => { POWER.tab = k; paintWork(); } }, l)));
    const rv = h("input", { type: "checkbox", id: "pw-rev", checked: POWER.reviewed, disabled: !POWER.tested || POWER.live, onchange: (e) => { POWER.reviewed = e.target.checked; paintWork(); } });
    const canWrite = can("workflows.write");
    const placeholder = JSON.stringify(w).includes("replace-me.invalid"); // the drafter's stand-in destination: never switch that on
    work.replaceChildren(h("section", { class: "card stack", "aria-label": "Workspace" },
      h("div", { class: "card-head" }, h("h2", { style: "margin:0" }, w.name), h("span", { class: "grow" }), h("span", { class: "b " + (POWER.live ? "ok" : "warn") }, POWER.live ? "Live" : "Draft · switched off")),
      tabBar, h("div", { role: "tabpanel", "aria-labelledby": "pw-tab-" + POWER.tab }, body),
      h("div", { class: "pw-actions" },
        h("button", { class: "btn", type: "button", id: "pw-test", disabled: POWER.live || !canWrite, onclick: testIt }, icon("run"), "Test on a real event"),
        h("label", { class: "pw-gate", for: "pw-rev" }, rv, h("span", null, "I've read the steps and I approve this")),
        h("button", { class: "btn primary", type: "button", id: "pw-live", disabled: !(POWER.tested && POWER.reviewed) || POWER.live || !canWrite || placeholder, onclick: enable }, POWER.live ? "Live" : "Switch it on")),
      placeholder && !POWER.live ? h("div", { class: "warnline" }, icon("alert"), "A destination is still a placeholder (replace-me.invalid). Open it in the builder and set the real address or pack action; it cannot be switched on until then.", h("button", { class: "btn", type: "button", style: "margin-left:8px", onclick: () => go("workflows", w.id) }, "Open in the builder")) : null,
      !POWER.tested && !POWER.live ? h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "“Switch it on” unlocks after a successful test and your approval. The server also checks readiness.") : null,
      readinessList(c.readiness)));
  }

  const form = h("form", { class: "stack", onsubmit: (e) => { e.preventDefault(); ask(input.value); } },
    h("div", { class: "pw-chips", role: "group", "aria-label": "Examples" }, POWER_EXAMPLES.map((t) => h("button", { class: "pw-chip", type: "button", onclick: () => { input.value = t; input.focus(); } }, t.length > 58 ? t.slice(0, 56) + "…" : t))),
    h("div", { class: "field" }, h("label", { for: "pw-hook" }, "Which events?"), hookSel),
    h("div", { class: "field" }, h("label", { for: "pw-in" }, POWER.cur ? "Ask for a change" : "What should happen?"), input),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", id: "pw-send" }, icon("ai"), POWER.cur ? "Change it" : "Build it"),
      POWER.cur ? h("button", { class: "btn ghost", type: "button", onclick: () => { Object.assign(POWER, { msgs: [], req: "", cur: null, prev: null, dry: null, tested: false, reviewed: false, live: false, tab: "steps" }); go("power"); } }, "Start over") : null));
  paintChat(); paintWork();
  return h("div", null, pageHead("POWER", "Say it. It's built. Then test it and approve it before it can run."),
    h("div", { class: "board stack" }, h("div", { class: "pw-grid" }, h("section", { class: "card stack pw-left", "aria-label": "Chat" }, chat, form), work), connectCard()));
}

// ---------- Connect any tool (FR33 Bible F12): paste example curl calls, get a connector pack proven on a local mock ----------
// Drives POST /api/packs/generate (preview + mock proof, writes nothing) and POST /api/packs/install (admin: writes to the DATA dir).
// The credential in an example call is never stored; the report says which secret to set instead.
const CONNECT = { text: "", id: "", res: null, busy: false, installed: false };
function connectCard() {
  const box = h("div", { class: "stack", id: "cx-out", role: "status", "aria-live": "polite" });
  const ta = h("textarea", { class: "input mono", id: "cx-in", rows: "6", maxlength: "20000", spellcheck: "false", placeholder: "curl https://api.example.com/v1/users/{id} -H 'Authorization: Bearer $TOKEN'\n\ncurl -X POST https://api.example.com/v1/users/search -H 'Content-Type: application/json' -d '{\"q\":\"ada\"}'" });
  ta.value = CONNECT.text;
  ta.addEventListener("input", () => { CONNECT.text = ta.value; });
  const idIn = h("input", { class: "input mono", id: "cx-id", maxlength: "40", placeholder: "optional, e.g. acme_hr", value: CONNECT.id });
  idIn.addEventListener("input", () => { CONNECT.id = idIn.value.trim(); });
  const goBtn = h("button", { class: "btn primary", type: "button", id: "cx-go", disabled: !can("workflows.write"), onclick: generate }, icon("ai"), "Generate connector");
  async function generate() {
    const parts = CONNECT.text.split(/\n(?=curl(?:\.exe)?\s)/).map((x) => x.trim()).filter(Boolean);
    if (!parts.length) { box.replaceChildren(h("ul", { class: "errlist" }, h("li", null, "Paste at least one curl command."))); return; }
    CONNECT.busy = true; CONNECT.res = null; CONNECT.installed = false; box.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "Reading your calls, writing the connector, proving it on a local mock…"));
    try { CONNECT.res = await api("POST", "/api/packs/generate", { examples: parts.map((curl) => ({ curl })), ...(CONNECT.id ? { id: CONNECT.id } : {}) }); }
    catch (e) { CONNECT.res = { ok: false, errors: (e.body && e.body.errors) || [e.message], skipped: (e.body && e.body.skipped) || [] }; }
    CONNECT.busy = false; paint();
  }
  async function install() {
    try { await api("POST", "/api/packs/install", { pack: CONNECT.res.pack }); CONNECT.installed = true; await refreshCounts(); toast("Connector installed", CONNECT.res.pack.id + " is loaded, unverified. Set its secrets in Settings, then use it as an action.", "ok", "check"); }
    catch (e) { toast("Not installed", ((e.body && e.body.errors) || [e.message]).join(" · "), "bad", "alert"); }
    paint();
  }
  function paint() {
    const r = CONNECT.res;
    if (!r) return;
    if (!r.ok) { box.replaceChildren(h("ul", { class: "errlist" }, (r.errors || []).map((x) => h("li", null, x)))); return; }
    const pass = r.mock.results.filter((x) => x.ok).length;
    add((box.replaceChildren(), box), [
      h("div", { class: r.mock.ok ? "okline" : "warnline" }, `${r.pack.name}: ${plural(Object.keys(r.pack.actions).length, "action")}. Mock proof: ${pass} of ${r.mock.results.length} checks passed. Unverified: this was never run against the real service.`),
      r.skipped && r.skipped.length ? h("ul", { class: "errlist" }, r.skipped.map((s) => h("li", null, `Example ${s.index + 1} was skipped: ${s.reason}`))) : null,
      h("div", { class: "row", style: "gap:6px" }, Object.entries(r.pack.actions).map(([n, a]) => h("span", { class: "b step", title: a.description }, n, a.requires_approval ? " · approval" : a.read_only ? " · read-only" : ""))),
      r.secrets_needed.length ? h("div", { class: "warnline" }, icon("key"), "Set these secrets before use (the values from your examples were NOT stored): " + r.secrets_needed.join("; ")) : null,
      r.notes.length ? h("ul", { class: "pw-notes" }, r.notes.map((n) => h("li", null, n))) : null,
      h("details", { class: "io" }, h("summary", null, "Proof checks"), h("ul", { class: "checklist" }, r.mock.results.map((x) => h("li", { class: x.ok ? "ok" : "todo" }, h("span", { class: "ic", "aria-hidden": "true" }, icon(x.ok ? "check" : "x")), h("span", null, x.label + (x.ok ? "" : ": " + x.detail)))))),
      h("details", { class: "io" }, h("summary", null, "The pack file (" + r.file + ")"), h("pre", { class: "code" }, pretty(r.pack))),
      h("div", { class: "row" }, h("button", { class: "btn primary", type: "button", id: "cx-install", disabled: !r.mock.ok || CONNECT.installed || !can("users.manage"), onclick: install }, CONNECT.installed ? "Installed" : "Install connector"),
        !can("users.manage") ? h("span", { class: "muted", style: "font-size:12.5px" }, "Installing needs an admin: it adds a host this install may call.") : !r.mock.ok ? h("span", { class: "muted", style: "font-size:12.5px" }, "Not installable until the mock proof passes.") : null)]);
  }
  const card = h("section", { class: "card stack", "aria-label": "Connect any tool" },
    h("h2", { style: "margin:0" }, "Connect any tool"),
    h("p", { class: "muted", style: "margin:0" }, "No connector for it? Paste an example API call (or several). POWER writes the connector as a plain file and proves it on a local mock that it sends exactly what your example sent. Credentials in your examples are never stored."),
    h("div", { class: "field" }, h("label", { for: "cx-in" }, "Example curl calls (one per command)"), ta),
    h("div", { class: "field" }, h("label", { for: "cx-id" }, "Connector id"), idIn),
    h("div", { class: "row" }, goBtn), box);
  paint();
  return card;
}
