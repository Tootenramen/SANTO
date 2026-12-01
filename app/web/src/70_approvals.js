// ===== Approvals inbox: what is being asked, what the AI said, and exactly what happens if you approve =====

// The server signs every decision as the authenticated principal (user:<name>, or "bootstrap"); show exactly that.
const me = () => (S.me ? (S.me.bootstrap ? "bootstrap" : S.me.name) : "you");
const secretRefs = (v) => [...new Set([...JSON.stringify(v ?? "").matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))];
// What one step would do, in words. EVERY step type must say something: a step this list skips would let the card claim
// "nothing else happens" while approving sends an action. A type the console does not know is named, never dropped.
function describeStep(d) {
  switch (d.type) {
    case "http": return { ic: "http", t: `Sends ${d.method || "GET"} to ${d.url}`, d: [secretRefs(d).length ? "using secret " + secretRefs(d).join(", ") + " (value never shown)" : "no secrets", typeof d.body === "string" && d.body ? "text body: " + d.body : d.body && Object.keys(d.body).length ? "body fields: " + Object.keys(d.body).join(", ") : ""].filter(Boolean).join(" · "), danger: true, undo: "Cannot be undone from here: the other system receives it. Reverse it there." };
    case "action": return { ic: "library", actions: [d.action], t: `Runs the pack action ${d.action}`, d: d.input && typeof d.input === "object" && Object.keys(d.input).length ? "input fields: " + Object.keys(d.input).join(", ") : "", danger: true, undo: "Only if this action has an undo: after it runs, the run page lists it under Reversible actions. Otherwise reverse it in the other system." };
    case "case": return { ic: "case", t: `Opens a case: ${d.title || "Untitled"}`, d: "severity " + (d.severity || "medium"), undo: "Close or merge the case." };
    case "ai": return { ic: "ai", t: "Asks the AI", d: d.instruction, undo: "Nothing to undo: the answer stays untrusted." };
    case "agent": return { ic: "ai", t: "Starts an AI agent", d: [d.goal, (d.tools || []).length ? "tools: " + d.tools.map((x) => x.action || x.builtin).join(", ") : ""].filter(Boolean).join(" · "), undo: "It only looks things up: an action it wants is a proposal, not a call." };
    case "set": return { ic: "set", t: "Stores values", d: Object.keys(d.vars || {}).join(", "), undo: "Overwrite the values; the run record keeps the old ones." };
    case "log": return { ic: "log", t: "Writes a log line", d: d.message, undo: "Harmless." };
    case "lookup": return { ic: "search", t: `Reads the data table ${d.table || ""}`, d: "", undo: "Nothing to undo: it only reads." };
    case "table_upsert": return { ic: "set", t: `Writes to the data table ${d.table || ""}`, d: "other workflows may act on what is in it", danger: true, undo: "Edit the table under Data tables." };
    case "table_delete": return { ic: "trash", t: `Deletes from the data table ${d.table || ""}`, d: "other workflows may act on what is in it", danger: true, undo: "Add the rows again under Data tables." };
    case "run_workflow": return { ic: "wf", t: `Starts the workflow ${wfName(d.workflow)}`, d: "its own steps decide what else happens", danger: true, undo: "Depends on what that workflow does: read its steps." };
    case "ask": return { ic: "approve", t: "Makes a one-time form link for a person outside the console", d: d.message || d.title || "", undo: "Cancel the task from the run." };
    case "wait": return { ic: "wait", t: d.task ? "Waits for the answer to the form link" : "Waits, then continues", d: "", undo: "Nothing to undo." };
    case "foreach": { const inner = d.do ? describeStep(d.do) : { t: "an unknown step" }; return { ...inner, ic: "replay", t: "For each item of a list: " + inner.t }; }
    case "parallel": { const all = (d.branches || []).map(describeStep); return { ic: "wf", actions: all.flatMap((x) => x.actions || []), t: `At the same time: ${all.map((x) => x.t).join("; ")}`, d: all.map((x) => x.d).filter(Boolean).join(" · "), danger: all.some((x) => x.danger), undo: [...new Set(all.map((x) => x.undo))].join(" ") }; }
  }
  return { ic: "alert", t: `Runs a "${d.type}" step this console cannot describe`, d: "read the workflow before approving", danger: true, undo: "Unknown." };
}
// A case step's title and severity are templates in the workflow. The server's preview says what the engine would open now;
// the console never fills a template in itself. A case the preview does not name is not worked out yet, and that is said.
function describeCase(d, known) {
  const seen = d.id !== undefined && known.get(d.id);
  if (seen) return { ic: "case", t: `Opens a case: ${seen.title}`, d: "severity " + seen.severity, ai: seen.ai_derived === true, undo: "Close or merge the case." };
  const c = describeStep(d);
  if (!(String(d.title ?? "") + String(d.severity ?? "")).includes("{{")) return c;
  return { ...c, t: "Opens a case; its title and severity are not worked out yet", d: `the workflow says: title ${d.title || "Untitled"} · severity ${d.severity || "medium"}` };
}
function previewCases(a) {
  const p = parseJ(a.preview_json);
  return new Map((p && Array.isArray(p.cases) ? p.cases : []).filter((c) => c && typeof c.step === "string").map((c) => [c.step, c]));
}
// Shipped templates guard a change with "this value was sent as one piece of text and is not blank" (older installed
// copies: "not empty"), written out for each field. Only those exact forms are put into words; everything else of a
// condition is shown as written. In the engine == is strict, so str(x) == x holds only for text, num(x) == x only for a
// number.
const GUARD_WORDS = { t: "non-empty text", b: "text that is not blank", n: "a number or non-empty text", m: "a number or text that is not blank" };
function plainWhen(when) {
  const P = "([A-Za-z_][A-Za-z0-9_.]*)";
  const FILLED = "(?:trim\\(\\1\\)|\\1) != ''";
  const one = (text, re, plain, trimmed) => text.replace(re, (all, ...m) => {
    const path = m[0], at = m[m.length - 2], whole = m[m.length - 1];
    // a "!" in front belongs to the first comparison only, so the pair is not one thing there
    let i = at - 1;
    while (whole[i] === " " || whole[i] === "\n") i--;
    return whole[i] === "!" ? all : `[${all.includes("trim(") ? trimmed : plain}:${path}]`;
  });
  let s = String(when);
  s = one(s, new RegExp(`\\(str\\(${P}\\) == \\1 \\|\\| num\\(\\1\\) == \\1\\) && ${FILLED}`, "g"), "n", "m");
  s = one(s, new RegExp(`(?<![\\w.])str\\(${P}\\) == \\1 && ${FILLED}`, "g"), "t", "b");
  // the same two the other way round. Here the path is first met in what must not be blank.
  s = one(s, new RegExp(`(?<![\\w.])trim\\(${P}\\) != '' && str\\(\\1\\) == \\1(?![\\w.])`, "g"), "b", "b");
  s = one(s, new RegExp(`(?<![\\w.])${P} != '' && str\\(\\1\\) == \\1(?![\\w.])`, "g"), "t", "t");
  // several of one kind in a row are said once
  return s.replace(/\[([tbnm]):[\w.]+\](?: && \[\1:[\w.]+\])*/g, (run, kind) => {
    const names = run.split(" && ").map((x) => x.slice(3, -1));
    return names.length === 1 ? `${names[0]} is ${GUARD_WORDS[kind]}` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are each ${GUARD_WORDS[kind]}`;
  });
}

function consequences(defs, fromIdx, known = new Map()) {
  const out = [];
  for (let i = fromIdx + 1; i < defs.length; i++) {
    const d = defs[i];
    if (d.type === "approval") {
      // a conditional approval is skipped when its condition is false, and what follows then runs on THIS decision
      if (!d.when) { out.push({ ic: "approve", t: "Then asks for another approval", d: d.message }); break; }
      out.push({ ic: "alert", t: "Asks for another approval only if its condition holds", d: "only if " + plainWhen(d.when) + " · otherwise what is listed below runs without asking again", danger: true });
      continue;
    }
    const c = d.type === "case" ? describeCase(d, known) : describeStep(d);
    if (d.when) c.d = (c.d ? c.d + " · " : "") + "only if " + plainWhen(d.when);
    out.push(c);
  }
  if (!out.length) out.push({ ic: "check", t: "Finishes the run", d: "Nothing else happens." });
  return out;
}

// A "rebind" approval (a request changed after it was approved) sits ON the step that approving sends, so the list has to
// start with that step; an ordinary approval is its own step and the list starts after it.
const consequencesFor = (defs, a) => consequences(defs, a.kind === "rebind" ? a.step_idx - 1 : a.step_idx, previewCases(a));

ROUTES.approvals = {
  title: "Approvals", live: true,
  async render() {
    await refreshCounts();
    const tab = store.get("approvals.tab", "pending");
    const list = tab === "pending" ? S.approvals : [...await api("GET", "/api/approvals?status=approved&limit=50"), ...await api("GET", "/api/approvals?status=rejected&limit=50")].sort((a, b) => (b.decided_at || 0) - (a.decided_at || 0));
    const runs = tab === "pending" ? await Promise.all(list.map((a) => api("GET", "/api/runs/" + a.run_id).catch(() => null))) : [];
    await Promise.all(runs.map(async (run) => {
      const w = run && S.workflows.find((x) => x.id === run.workflow_id);
      if (!w || w.version === run.workflow_version) return;
      const old = (await api("GET", `/api/workflows/${w.id}/versions`).catch(() => [])).find((v) => v.version === run.workflow_version);
      run.definition = old ? old.workflow : null; // null: unknown, so the card lists no consequences rather than wrong ones
    }));
    // the loaded packs, to say beside each action whether its pack was tested; asked only when something is waiting
    const packs = tab === "pending" && list.length ? await api("GET", "/api/packs").then((r) => r.packs || [], () => null) : [];
    // runs parked on a link sent to someone outside the console; null = could not be loaded, which is not "none"
    const parked = tab === "pending" ? await api("GET", "/api/waiting?limit=500").catch(() => null) : [];
    const tabs = h("div", { class: "chips", role: "group", "aria-label": "Show" }, [["pending", `Pending (${S.countsFailed ? "?" : S.approvals.length})`], ["history", "Decided"]].map(([v, l]) => h("button", { type: "button", class: "chip", "aria-pressed": tab === v ? "true" : "false", onclick: () => { store.set("approvals.tab", v); render(true); } }, l)));
    if (tab !== "pending") return h("div", null, pageHead("Approvals", "Every decision is signed into the audit chain with who made it and why.", tabs),
      h("div", { class: "board" }, list.length ? h("div", { class: "tbl-wrap" }, h("table", null, h("thead", null, h("tr", null, ["Decided", "Question", "Decision", "By", "Note", "Run"].map((c) => h("th", { scope: "col" }, c)))),
        h("tbody", null, list.map((a) => h("tr", null, h("td", { title: fmtTime(a.decided_at) }, ago(a.decided_at)), h("td", null, a.message), h("td", null, statusBadge(a.status)), h("td", null, a.decided_by || ""), h("td", { class: "muted" }, a.note || ""), h("td", null, h("a", { class: "mono", href: "#/runs/" + a.run_id }, short(a.run_id, 10))))))))
        : empty("approve", "No decisions yet", "Approved and rejected requests will be listed here.")));
    return h("div", null,
      pageHead("Approvals", "Workflows stop here before they act. Read what will happen, then decide. Keyboard: A or R moves to Approve or Reject on the first card; Enter confirms.", tabs),
      h("div", { class: "board stack" }, S.countsFailed ? notLoaded(list.length ? "The latest approvals" : "Pending approvals") : null, list.length ? list.map((a, i) => approvalCard(a, runs[i], i === 0, packs))
        : S.countsFailed ? null : empty("approve", "Inbox zero", "Nothing is waiting on you. Add an \"Ask a human\" step to any workflow and its requests land here, with the full context.", h("a", { class: "btn", href: "#/workflows" }, "Open workflows")), waitingOnOthers(parked)));
  },
};
// An "ask" step's link is out and a run is waiting for the answer: nothing for you to decide, but you can see it and
// withdraw the link. The API never returns the link or its token.
function waitingOnOthers(parked) {
  if (!parked) return notLoaded("Links waiting for someone's answer");
  const tasks = parked.filter((w) => w.waiting_on === "task" && w.task && w.task.status === "pending");
  const cut = parked.length >= 500;
  if (!tasks.length && !cut) return null;
  const withdraw = async (w) => {
    if (!(await confirmDialog("Withdraw this link?", "The link stops working. The run waiting on it continues with no answer, marked as cancelled.", "Withdraw the link", true))) return;
    try { await api("POST", "/api/tasks/" + w.task.id + "/cancel"); toast("Link withdrawn", "The run continues without an answer.", "warn", "x"); }
    catch (e) { fail(e); }
    render(true);
  };
  return h("section", { class: "card flat stack", "aria-labelledby": "others-h", "data-testid": "waiting-others" },
    h("div", { class: "card-head" }, h("h2", { id: "others-h", class: "grow" }, "Waiting on someone else"), tasks.length ? h("span", { class: "b info" }, plural(tasks.length, "link")) : null),
    tasks.length ? h("p", { class: "muted", style: "margin:0;font-size:13.5px" }, "A run is paused until the person who was sent the link answers, or the link expires. Nothing here needs your approval.") : null,
    h("ul", { class: "light-samples" }, tasks.map((w) => h("li", { "data-task": w.task.id },
      h("span", { style: "min-width:0;overflow-wrap:anywhere" }, h("b", { style: "display:block" }, wfName(w.workflow_id)),
        h("span", { class: "muted", style: "font-size:13px" }, `step "${w.step}" · waiting since ${ago(w.since)} · ${w.task.expires_at <= Date.now() ? "link expired, the run continues shortly" : "link expires " + fmtTime(w.task.expires_at)}`)),
      h("span", { class: "row", style: "gap:8px" }, h("a", { class: "btn sm", href: "#/runs/" + w.run_id }, icon("run"), "See the run"),
        can("approvals.decide") ? h("button", { class: "btn sm", type: "button", "aria-label": "Withdraw the link for " + wfName(w.workflow_id), onclick: () => withdraw(w) }, icon("x"), "Withdraw the link") : null)))),
    cut ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Only the 500 oldest waiting runs were checked, so there may be more links than are listed.") : null);
}
// An approval may ask for typed input (a closed JSON-schema subset): one control per property; read() returns the
// value to send, with numbers and booleans typed. The server validates again and answers 422 form_invalid with errors.
function schemaInputs(schema, idp) {
  const req = new Set(schema.required || []), readers = [];
  const nodes = Object.entries(schema.properties || {}).map(([k, p]) => {
    const id = idp + "-" + k, lbl = (p.title || k.replace(/_/g, " ")) + (req.has(k) ? " (required)" : "");
    const hint = p.description ? h("span", { class: "hint" }, p.description) : null;
    if (p.type === "boolean") {
      const cb = h("input", { type: "checkbox", id, checked: p.default === true });
      readers.push(() => [k, cb.checked]);
      return h("label", { class: "row", style: "gap:8px;font-weight:650;font-size:13px", for: id }, cb, lbl);
    }
    if (Array.isArray(p.enum)) {
      const sel = h("select", { class: "input", id }, req.has(k) ? null : h("option", { value: "" }, "(not set)"), p.enum.map((x) => h("option", { value: String(x), selected: p.default === x ? "" : null }, String(x))));
      readers.push(() => [k, sel.value === "" ? undefined : p.enum.find((x) => String(x) === sel.value)]);
      return h("div", { class: "field" }, h("label", { for: id }, lbl), sel, hint);
    }
    const num = p.type === "number" || p.type === "integer";
    const inp = h(p.maxLength && p.maxLength > 200 ? "textarea" : "input", { class: "input", id, type: num ? "number" : null, step: p.type === "integer" ? "1" : num ? "any" : null, min: p.minimum, max: p.maximum, maxlength: p.maxLength, required: req.has(k) ? "" : null, value: p.default !== undefined ? String(p.default) : null });
    readers.push(() => {
      if (num && roundsAway(inp.value)) {
        // shaped like the server's refusal of a form, so every caller shows it where it shows those
        const said = `${lbl}: ${inp.value.trim()} has more digits than a number field can carry exactly, so nothing was sent. Sent as a number, it would arrive as a different one.`;
        throw Object.assign(new Error(said), { status: 422, body: { errors: [said] } });
      }
      return [k, inp.value === "" ? undefined : num ? Number(inp.value) : inp.value];
    });
    return h("div", { class: "field" }, h("label", { for: id }, lbl), inp, hint);
  });
  const read = () => Object.fromEntries(readers.map((r) => r()).filter(([, v]) => v !== undefined));
  return { nodes, read };
}
// Every pack behind the actions in a consequence list, with the pack's own words and whether it was ever tested against
// the real service. catalog null = the list could not be loaded, which is said and never read as "tested".
function packWords(list, catalog) {
  const ids = [...new Set(list.flatMap((c) => c.actions || []).map((a) => String(a).split(".")[0]))];
  return ids.map((id) => {
    if (!catalog) return { name: id, words: "Whether this pack was tested against the real service could not be checked." };
    const k = catalog.find((x) => x.id === id);
    return k ? (k.verified ? null : { name: k.name + " (not verified)", words: k.description }) : { name: id, words: "This pack is not loaded now." };
  }).filter(Boolean);
}
function approvalCard(a, run, first, packs) {
  const w = run && S.workflows.find((x) => x.id === run.workflow_id);
  const pinned = run && run.definition !== undefined;
  const defs = pinned ? (run.definition ? run.definition.steps : []) : w ? w.workflow.steps : [];
  const aiSteps = run ? run.steps.filter((s) => (isAiStep(s) || aiSources(defs[s.idx]).length) && s.status === "succeeded" && s.idx < a.step_idx) : [];
  const note = h("input", { class: "input", id: "note-" + a.id, placeholder: "Optional note for the audit log", "aria-label": "Note", maxlength: "500" });
  const formSchema = a.form || (defs[a.step_idx] && defs[a.step_idx].form);
  const form = formSchema && can("approvals.decide") ? schemaInputs(formSchema, "fm-" + a.id) : null;
  const formErr = h("ul", { class: "errlist", hidden: true }); // the live role sits on a wrapper: on the list it stops being one
  const decide = async (decision) => {
    try {
      formErr.hidden = true;
      await api("POST", "/api/approvals/" + a.id, { decision, note: note.value, ...(form && decision === "approved" ? { input: form.read() } : {}) });
      toast(decision === "approved" ? "Approved" : "Rejected", decision === "approved" ? "The run continues." : "The run stopped. Nothing after this step ran.", decision === "approved" ? "ok" : "warn", decision === "approved" ? "check" : "x");
      render(true);
    } catch (e) {
      if (e.status === 422 && e.body && e.body.errors) { formErr.replaceChildren(...e.body.errors.map((x) => h("li", null, x))); formErr.hidden = false; return; }
      fail(e);
    }
  };
  const card = h("article", { class: "card approval", "aria-labelledby": "msg-" + a.id, "data-approval": a.id },
    h("div", { class: "row" }, h("span", { class: "b warn", "data-waited": "" }, "Waiting " + ago(a.requested_at)), w ? h("span", { class: "muted" }, w.name) : null, h("button", { class: "btn ghost sm", type: "button", style: "margin-left:auto", "data-testid": "explain-approval", onclick: () => anaApproval(a, w ? w.name : "", defs.length ? defs : null) }, icon("ai"), "Explain this"), h("a", { class: "mono", href: "#/runs/" + a.run_id, style: "font-size:12.5px" }, "run " + short(a.run_id, 10))),
    h("div", { class: "msg", id: "msg-" + a.id }, a.message),
    pinned ? h("div", { class: "warnline" }, icon("alert"), run.definition ? `The workflow changed after this run started. Shown here is version ${run.workflow_version}, the one approving continues.` : "The workflow changed after this run started and its old version cannot be read. Check the exact requests below before deciding.") : null,
    aiSteps.map((s) => { const o = parseJ(s.output_json) || {}; return [h("div", { class: "untrusted" }, h("div", { class: "ub" }, icon("shield"), `What the AI said in "${s.step_id}" · untrusted`), h("pre", { class: "code", style: "max-height:200px" }, aiReply(s, defs[s.idx], o))), floorNote(o)]; }),
    defs.length ? h("div", { class: "consequence" }, h("div", { class: "lab" }, "If you approve"),
      consequencesFor(defs, a).map((c) => h("div", { class: "act" }, h("span", { style: c.danger ? "color:var(--c-orange)" : "color:var(--muted)" }, icon(c.ic)), h("div", null, h("b", { style: "display:block;overflow-wrap:anywhere" }, c.t), c.ai ? h("span", { class: "b warn", "data-testid": "case-from-ai" }, "uses AI output · untrusted") : null, c.ai ? " " : null, c.d ? h("span", { class: "muted mono", style: "font-size:12px;overflow-wrap:anywhere" }, c.d) : null, c.undo ? h("span", { class: "muted", style: "display:block;font-size:12.5px" }, "To undo: " + c.undo) : null))),
      packWords(consequencesFor(defs, a), packs).map((p) => h("div", { class: "stack", "data-testid": "approval-pack", style: "gap:2px;margin-top:8px;font-size:13px;overflow-wrap:anywhere" }, h("b", null, p.name), h("span", { class: "muted" }, p.words))),
      h("p", { class: "muted", style: "margin:8px 0 0;font-size:12.5px" }, "Nothing here has happened yet. It runs only if you press Approve; if you do nothing, nothing happens.")) : pinned ? null : h("div", { class: "warnline", "data-testid": "no-consequences" }, icon("alert"), "What approving would do could not be loaded. Reload before you decide."),
    previewCuts(a).length ? h("div", { class: "warnline", "data-testid": "approval-cut" }, icon("alert"), h("div", { style: "flex:1;min-width:0;overflow-wrap:anywhere" }, previewCutLine(previewCuts(a)))) : null,
    approvalWhy(a),
    form ? h("fieldset", { class: "stack", style: "border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:0;gap:10px" }, h("legend", { class: "lab", style: "padding:0 6px" }, "The workflow needs your input to continue"), form.nodes, h("div", { role: "alert" }, formErr)) : null,
    can("approvals.decide") ? note : null,
    !can("approvals.decide") ? h("div", { class: "warnline" }, icon("shield"), `Your role (${S.me && S.me.role}) can read this request but not decide it. An approver or admin will.`) : h("div", { class: "row", style: "justify-content:flex-end" },
      h("button", { class: "btn danger", type: "button", onclick: () => decide("rejected") }, icon("x"), "Reject", h("kbd", null, "R")),
      h("button", { class: "btn ok", type: "button", onclick: () => decide("approved") }, icon("check"), "Approve as " + me(), h("kbd", null, "A"))));
  if (first) card.dataset.first = "1";
  // kept across redraws while all it shows is the same (keepStanding); how long it has waited and its place may change
  const waited = card.querySelector("[data-waited]");
  card.dataset.keep = "approval:" + a.id;
  card.dataset.sig = JSON.stringify([card.textContent.replace(waited.textContent, ""), formSchema || null, a.preview_json || null]);
  card.takeFrom = (fresh) => {
    card.querySelector("[data-waited]").textContent = fresh.querySelector("[data-waited]").textContent;
    if (fresh.dataset.first) card.dataset.first = "1"; else delete card.dataset.first;
  };
  return card;
}
document.addEventListener("keydown", (e) => {
  if (S.route.name !== "approvals" || overlayStack.length || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target; if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
  if (gPending && Date.now() - gPending < 1200) return; // "g a" is navigation, not a decision
  const c = document.querySelector("[data-first='1']"); if (!c) return;
  const btns = c.querySelectorAll(".row:last-child .btn");
  // focus only: a decision always takes a deliberate Enter or click, never one stray key
  if (e.key === "a" && btns[1]) { e.preventDefault(); btns[1].focus(); }
  if (e.key === "r" && btns[0]) { e.preventDefault(); btns[0].focus(); }
});
