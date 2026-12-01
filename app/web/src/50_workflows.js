// ===== Workflows: list + the visual builder (no JSON typed in normal use) =====

// What a typed action field is saved as. Text that would lose digits as a number stays text. The workflow still saves; a run
// then stops at that step with "expected ..., got string" before sending, and the field says so while it is typed.
const tooLongFor = (type, v) => type !== "string" && roundsAway(v.trim());
const TOO_LONG_WORDS = "This has more digits than a number field can carry exactly. It is kept as typed, so a run would stop at this step and send nothing.";
function actionValue(type, v) {
  const t = v.trim();
  if (roundsAway(t) && type !== "string") return v;
  if ((type === "number" || type === "integer") && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if ((type === "object" || type === "array") && /^[[{]/.test(t)) { try { return JSON.parse(t); } catch { return v; } }
  return v;
}

const STEP_META = {
  ai: { label: "Ask AI", ic: "ai", d: "Summarize, classify or extract. The answer is untrusted data." },
  approval: { label: "Ask a human", ic: "approve", d: "Pause until someone approves or rejects." },
  case: { label: "Open a case", ic: "case", d: "Track the incident with a title and severity." },
  http: { label: "Call an API", ic: "http", d: "Send a request to any tool. Egress is guarded." },
  set: { label: "Remember values", ic: "set", d: "Name values to reuse in later steps." },
  log: { label: "Write a log line", ic: "log", d: "Leave a note in the run record." },
  action: { label: "Run a pack action", ic: "library", d: "Call an integration pack (Slack, Okta, EDR…). The pack fixes the hosts it may reach." },
  agent: { label: "AI agent", ic: "ai", d: "A bounded agent: read-only tools, every argument traced to the event. Its output is untrusted." },
  foreach: { label: "For each item", ic: "replay", d: "Repeat the inner steps for every item of a list." },
  parallel: { label: "In parallel", ic: "wf", d: "Run branches at the same time and wait for all of them." },
  ask: { label: "Ask a person outside (form link)", ic: "approve", d: "Make a one-time link with a small form for someone who is not a console user. Send the link in a later step." },
  wait: { label: "Wait", ic: "wait", d: "Pause for a while, or until the person answers the form link." },
  lookup: { label: "Look up a table", ic: "search", d: "Read a value from a data table (watchlists, allow-lists)." },
  table_upsert: { label: "Write to a table", ic: "set", d: "Add or update rows in a data table." },
  table_delete: { label: "Delete from a table", ic: "set", d: "Remove rows from a data table." },
};
// What the field picker offers from one earlier step. Anything holding a model call is marked untrusted, as the engine
// taints it.
function stepFields(s) {
  const p = `steps.${s.id}.output`, ai = aiSources(s).includes(s.id);
  const f = (path, ty) => ({ path, ty: ai ? "AI \u00b7 untrusted" : ty, grp: s.id, taint: ai });
  if (s.type === "ai") return [...(s.expect_keys || []).map((k) => f(`${p}.json.${k}`)), f(`${p}.text`)];
  if (s.type === "agent") return ["verdict", "severity", "confidence", "summary"].map((k) => f(`${p}.final.${k}`)).concat(f(`${p}.escalate`));
  if (s.type === "foreach") return [f(`${p}.count`, "number"), f(`${p}.items`, "list")];
  if (s.type === "http" || s.type === "action") return [f(`${p}.status`, "number"), f(`${p}.body`, "any")];
  if (s.type === "case") return [f(`${p}.case_id`, "string")];
  if (s.type === "approval") return [f(`${p}.approved_by`, "string"), ...Object.keys((s.form && s.form.properties) || {}).map((k) => f(`${p}.input.${k}`, "human input"))];
  if (s.type === "set") return Object.keys(s.vars || {}).map((k) => ({ path: `vars.${k}`, ty: "value", grp: s.id }));
  if (s.type === "ask") return [f(`${p}.url`, "one-time link"), f(`${p}.task_id`, "string")];
  if (s.type === "wait" && s.task !== undefined) return [f(`${p}.answered`, "yes / no"), f(`${p}.answer`, "typed answer")];
  return [];
}
// end stepFields
const STEP_ORDER = ["ai", "approval", "ask", "wait", "case", "action", "http", "set", "log"];
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "workflow";

function pickField(hook, names) {
  const f = shapeFields(hook).find((x) => names.includes(x.path.split(".").pop().toLowerCase()));
  return f ? f.path : null;
}
function starterWorkflow(kind, hook) {
  const hid = hook ? hook.id : "*";
  const titleF = pickField(hook, ["alert", "title", "summary", "name", "description", "text", "rule"]);
  const sevF = pickField(hook, ["severity", "sev", "priority", "level"]);
  const title = titleF ? `{{ ${titleF} }}` : `Event from ${hook ? hook.name : "a hook"}`;
  const base = { id: slug((hook ? hook.name : "any") + "-" + kind), trigger: { hook: hid }, steps: [] };
  if (kind === "log") return { ...base, name: `Record ${hook ? hook.name : "events"}`, steps: [{ id: "note", type: "log", message: `Received ${title}` }] };
  if (kind === "case") return { ...base, name: `Case for ${hook ? hook.name : "every event"}`, steps: [{ id: "open-case", type: "case", title, severity: sevF ? `{{ ${sevF} }}` : "medium", tags: ["auto"] }] };
  return { ...base, name: `Triage ${hook ? hook.name : "events"}`, steps: [
    { id: "triage", type: "ai", instruction: "Triage this security event. Reply as JSON with summary, severity (low, medium, high or critical) and indicators.", input: "{{ event.body }}", expect_keys: ["summary", "severity"] },
    { id: "review", type: "approval", message: "Open a case? The AI suggests {{ steps.triage.output.json.severity }}: {{ steps.triage.output.json.summary }}" },
    { id: "open-case", type: "case", title, severity: "{{ steps.triage.output.json.severity }}", tags: ["triaged"] },
  ] };
}

// ---------- list ----------
ROUTES.workflows = {
  title: "Workflows", live: (arg) => !arg,
  async render(arg) {
    await refreshCounts();
    if (arg) return builder(arg);
    const list = S.workflows;
    const armed = list.some((w) => isScheduled(w.workflow.trigger)) ? await api("GET", "/api/schedules").catch(() => null) : [];
    return h("div", null,
      pageHead("Workflows", "What happens when an event arrives. Build them visually: trigger, steps, approvals. Every version is kept and audited.",
        h("a", { class: "btn", href: "#/library" }, icon("library"), "From a template"),
        can("workflows.write") && sourceHooks().length ? h("button", { class: "btn", type: "button", id: "wf-ai-draft", onclick: () => draftWithAi() }, icon("ai"), "Describe it, AI drafts it") : null,
        can("workflows.write") ? h("button", { class: "btn primary", type: "button", onclick: () => { S.draft = null; go("workflows", "new"); } }, icon("plus"), "New workflow") : null),
      h("div", { class: "board" }, S.countsFailed ? notLoaded(list.length ? "The latest workflows" : "Your workflows") : null, list.length ? h("div", { class: "grid-cards" }, list.map((w) => wfCard(w, armed)))
        : S.countsFailed ? null : empty("wf", "No workflows yet", "Start from a template or build one step by step. Workflows read the fields SANTO learned from your events.",
          h("a", { class: "btn primary", href: "#/library" }, "Browse templates"), h("button", { class: "btn", type: "button", onclick: () => { S.draft = null; go("workflows", "new"); } }, "Start blank"))));
  },
};
// armed: the server's schedule list, or null when it could not be loaded
function nextRunText(w, armed) {
  if (!isScheduled(w.workflow.trigger)) return "";
  if (!w.enabled) return "off: it will not run on its schedule";
  if (!armed) return "next run could not be loaded";
  const s = armed.find((x) => x.workflow_id === w.id);
  return !s ? "not armed yet: the next run is set within a moment" : s.next_at ? "next run " + fmtTime(s.next_at) + " your time" : "this schedule never fires";
}
function wfCard(w, armed) {
  const wf = w.workflow, next = nextRunText(w, armed);
  return h("article", { class: "card stack", style: "gap:12px" },
    h("div", { class: "row", style: "flex-wrap:nowrap" },
      h("div", { style: "flex:1;min-width:0" }, h("a", { href: "#/workflows/" + w.id, style: "font-weight:700;color:inherit;text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, w.name),
        h("span", { class: "muted", style: "font-size:12.5px" }, triggerText(wf.trigger) + (wf.trigger.when ? " · when " + wf.trigger.when : "")), next ? h("span", { class: "muted", style: "display:block;font-size:12.5px", "data-testid": "wf-next-run" }, next) : null),
      enableSwitch(w.enabled, `Workflow ${w.name} enabled`, async (v) => { await enableWorkflow(w, v); toast(v ? "Workflow enabled" : "Workflow paused", w.name, "ok", "wf"); }, can("workflows.write"))),
    h("div", { class: "row", style: "gap:4px", "aria-label": "Steps" }, wf.steps.map((s, i) => [i ? h("span", { class: "muted", "aria-hidden": "true" }, "›") : null,
      h("span", { class: "b step t-" + s.type, title: s.id }, icon(STEP_META[s.type] ? STEP_META[s.type].ic : "dot", "i"), (STEP_META[s.type] || { label: s.type }).label)])),
    h("div", { class: "row", style: "gap:6px" }, h("span", { class: "b" }, "v" + w.version), h("span", { class: "muted", style: "font-size:12.5px" }, "updated " + ago(w.updated_at)),
      h("a", { class: "btn sm ghost", href: "#/workflows/" + w.id, style: "margin-left:auto" }, "Open", icon("arrow"))));
}

// ---------- triggers: exactly one of a hook or a schedule (cron, UTC), as the engine requires ----------
const isScheduled = (t) => t.schedule !== undefined;
const triggerText = (t) => (isScheduled(t) ? `on the schedule "${t.schedule}" (UTC)` : "on " + hookName(t.hook));
// only the shape is checked here; the server checks the ranges and its message is shown if it refuses
function scheduleProblem(expr) {
  const parts = String(expr).trim().split(/\s+/);
  if (parts.length !== 5) return "A schedule needs five fields: minute, hour, day of month, month, day of week.";
  const bad = parts.find((p) => !p.split(",").every((x) => /^(\*|\d+(-\d+)?)(\/\d+)?$/.test(x)));
  return bad ? `"${bad}" is not a schedule field. Use numbers, *, ranges like 1-5, lists like 1,15 or steps like */10.` : "";
}

// ---------- validation (mirrors server/engine validateWorkflow, plus the taint rule as a design-time lint) ----------
function lint(wf) {
  const errs = { wf: [], trigger: [], steps: wf.steps.map(() => []), warn: wf.steps.map(() => []) };
  if (!wf.name || !wf.name.trim()) errs.wf.push("Give it a name.");
  if (!ID_RE.test(wf.id || "")) errs.wf.push("The id must be lowercase letters, digits, - or _ (max 40).");
  if (isScheduled(wf.trigger)) { const p = scheduleProblem(wf.trigger.schedule); if (p) errs.trigger.push(p); }
  else if (!wf.trigger.hook) errs.trigger.push("Pick which hook starts it.");
  if (!wf.steps.length) errs.wf.push("Add at least one step.");
  if (wf.steps.length > 50) errs.wf.push("At most 50 steps.");
  const seen = new Set();
  // only string values hold templates; counting over serialized JSON would see nested objects closing as "}}"
  const braces = (v) => typeof v === "string" ? (v.match(/{{/g) || []).length === (v.match(/}}/g) || []).length : v && typeof v === "object" ? Object.values(v).every(braces) : true;
  wf.steps.forEach((s, i) => {
    const e = errs.steps[i];
    if (!ID_RE.test(s.id || "")) e.push("Step id must be lowercase letters, digits, - or _.");
    else if (seen.has(s.id)) e.push(`Another step is already called "${s.id}".`);
    seen.add(s.id);
    if (s.type === "http" && !(s.url || "").trim()) e.push("Enter the URL to call.");
    if (s.type === "ai" && !(s.instruction || "").trim()) e.push("Tell the AI what to do.");
    if (s.type === "approval" && !(s.message || "").trim()) e.push("Write the question the approver sees.");
    if (s.type === "approval" && s.continue_on_error) e.push("An approval cannot be set to continue if it fails. Remove that setting under \"Conditions and error handling\".");
    if (s.type === "ask" && !(s.title || "").trim()) e.push("Give the form a title the person sees.");
    if (s.type === "ask" && !s.form) e.push("Add at least one field for the person to fill in.");
    // the server accepts an empty list, and then no answer can ever be valid: catch it here
    if ((s.type === "ask" || s.type === "approval") && s.form) for (const [k, p] of Object.entries(s.form.properties || {})) if (Array.isArray(p.enum) && !p.enum.length) e.push(`"${k}" is "one of a list" with no choices, so nobody could answer it. Add choices.`);
    if (s.type === "wait" && s.task !== undefined) {
      const asks = wf.steps.slice(0, i).filter((x) => x.type === "ask");
      if (!asks.some((x) => `{{ steps.${x.id}.output.task_id }}` === s.task)) e.push("Pick the form (an earlier \"Ask a person\" step) this step waits for.");
      else if (!wf.steps.slice(wf.steps.findIndex((x) => `{{ steps.${x.id}.output.task_id }}` === s.task) + 1, i).some((x) => (x.type === "http" || x.type === "action") && JSON.stringify(x).includes(".output.url"))) e.push("Nobody has the link yet: add a step between the form and this wait that sends steps.<form>.output.url (an API call or pack action).");
    }
    if (s.type === "action") {
      const a = packAction(s.action);
      if (!s.action) e.push("Pick the pack action to run.");
      else if (packCat && !a) e.push(`No loaded pack provides "${s.action}".`);
      if (a) {
        const sch = a.action.input_schema || {};
        (sch.required || []).filter((k) => s.input == null || s.input[k] === undefined || s.input[k] === "").forEach((k) => e.push(`Fill in "${k}".`));
        if (a.action.requires_approval && !wf.steps.slice(0, i).some((x) => x.type === "approval")) e.push(`"${s.action}" acts on a live system: add an "Ask a human" step before it.`);
      }
    }
    if (!braces(s)) e.push("A {{ field }} is not closed.");
    // taint: an http step that uses AI output needs a human approval after that AI step
    if ([s, s.do, ...(s.branches || [])].some((x) => x && (x.type === "http" || x.type === "action"))) {
      const text = JSON.stringify(s);
      for (let j = 0; j < i; j++) {
        for (const id of aiSources(wf.steps[j])) {
          if (wf.steps.slice(j + 1, i).some((x) => x.type === "approval" && !x.when)) continue; // a conditional one may be skipped
          const direct = text.includes(`steps.${id}.`) || text.includes(`steps.${id} `) || text.includes(`steps.${id}}`);
          const viaVars = /vars\./.test(text) && wf.steps.slice(j + 1, i).some((x) => x.type === "set" && JSON.stringify(x).includes(`steps.${id}`));
          if (direct || viaVars) e.push(`Uses the AI answer from "${id}" without a human approval in between. It would be blocked at run time.`);
          else errs.warn[i].push(`Runs after AI step "${id}" with no approval in between. Fine as long as it does not use the AI answer.`);
        }
      }
    }
  });
  const count = errs.wf.length + errs.trigger.length + errs.steps.reduce((n, x) => n + x.length, 0);
  return { ...errs, count };
}

// ---------- condition builder: rows <-> expression ----------
// An "any case" row is written lower(field) against the value in small letters, as the shipped templates write it.
const OPS = [["==", "is"], ["!=", "is not"], ["contains", "contains"], ["~==", "is (any case)"], ["~!=", "is not (any case)"], ["~contains", "contains (any case)"], [">", "greater than"], ["<", "less than"], ["exists", "exists"]];
const quoted = (v) => "'" + String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
const lit = (v) => (/^-?\d+(\.\d+)?$/.test(v) ? v : v === "true" || v === "false" ? v : quoted(v));
function rowsToExpr(rows) {
  return rows.filter((r) => r.field).map((r) => (r.op === "exists" ? `exists(${r.field})`
    // always quoted: lower() gives text, which never equals a bare number or true
    : r.op.startsWith("~") ? `lower(${r.field}) ${r.op.slice(1)} ${quoted(String(r.value ?? "").toLowerCase())}`
    : `${r.field} ${r.op} ${lit(r.value ?? "")}`)).join(" && ");
}
function exprToRows(expr) {
  if (!expr) return [];
  const out = [];
  for (const part of expr.split("&&").map((p) => p.trim())) {
    let m = /^exists\(([A-Za-z0-9_.-]+)\)$/.exec(part);
    if (m) { out.push({ field: m[1], op: "exists", value: "" }); continue; }
    m = /^lower\(([A-Za-z0-9_.-]+)\)\s*(==|!=|contains)\s*'((?:[^'\\]|\\.)*)'$/.exec(part);
    if (m) {
      const value = m[3].replace(/\\(.)/g, "$1");
      // a value with a capital in it can never match: saving it as a row would change what the condition does
      if (value !== value.toLowerCase()) return null;
      out.push({ field: m[1], op: "~" + m[2], value }); continue;
    }
    m = /^([A-Za-z0-9_.-]+)\s*(==|!=|>|<|contains)\s*(?:'((?:[^'\\]|\\.)*)'|(-?\d+(?:\.\d+)?|true|false))$/.exec(part);
    if (!m) return null; // not representable as rows: keep the text editor
    out.push({ field: m[1], op: m[2], value: m[3] !== undefined ? m[3].replace(/\\(.)/g, "$1") : m[4] });
  }
  return out;
}

// ---------- the builder ----------
let secretNames = [];
let packCat = null; // loaded packs (GET /api/packs) for the action step; null on servers without packs
const packAction = (ref) => { const m = /^([a-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(ref || ""); const p = m && packCat && packCat.find((k) => k.id === m[1]); return p && p.actions[m[2]] ? { pack: p, name: m[2], action: p.actions[m[2]] } : null; };
// Hosts the raw HTTP steps already name, so limiting a workflow to them is one click instead of typing a list. Only a
// literal host counts: one built from a {{ field }} cannot be suggested (whoever sends the event would pick it).
function httpHosts(steps, out = { hosts: new Set(), templated: [] }) {
  for (const s of steps || []) {
    if (!s) continue;
    if (s.type === "http" && s.url) {
      const m = /^https?:\/\/([^/?#]*)/i.exec(String(s.url).trim());
      let host = "";
      if (m && !/[{}@]/.test(m[1])) { try { host = new URL(m[0]).host; } catch { host = ""; } }
      if (host) out.hosts.add(host); else out.templated.push(s.id);
    }
    if (s.do) httpHosts([s.do], out);
    if (s.branches) httpHosts(s.branches, out);
  }
  return out;
}
function egressEditor(wf, changed) {
  const { hosts, templated } = httpHosts(wf.steps);
  const allow = wf.egress && Array.isArray(wf.egress.allow) ? wf.egress.allow : null;
  // an exact entry only: the server also honours wildcards, so "not listed" is a prompt to look, not a verdict
  const missing = allow ? [...hosts].filter((x) => !allow.includes(x)) : [];
  const btn = (id, label, fn) => h("button", { class: "btn sm", type: "button", id, style: "align-self:flex-start", onclick: () => { fn(); changed(); } }, label);
  return h("fieldset", { class: "stack", style: "border:0;padding:0;margin:0;gap:8px;min-width:0", "data-egress": "" }, h("legend", { class: "lbl" }, "Where HTTP steps may connect"),
    allow ? h("div", { class: "chips" }, allow.map((x) => h("span", { class: "b mono", style: "text-transform:none;overflow-wrap:anywhere;white-space:normal" }, x)))
      : h("p", { class: "muted", style: "margin:0;font-size:13px" }, "No limit: raw HTTP steps may reach any public host. Private and metadata addresses are always refused. Pack actions keep their own lists."),
    !allow && hosts.size ? btn("wf-egress-limit", `Only allow ${[...hosts].join(", ")}`, () => { wf.egress = { allow: [...hosts] }; }) : null,
    missing.length ? btn("wf-egress-add", `Also allow ${missing.join(", ")}`, () => { wf.egress = { allow: [...allow, ...missing] }; }) : null,
    allow ? btn("wf-egress-clear", "Remove the limit", () => { delete wf.egress; }) : null,
    templated.length ? h("span", { class: "hint" }, `Step ${templated.join(", ")} builds its host from a field, so it cannot be suggested here.`) : null);
}

// What a failed step does to the run. An approval gets no switch: the server never lets a run past one that nobody gave.
// "Still mark the run failed" is the server's fail_at_end, which it accepts only together with continue_on_error.
function errorHandling(s, changed, redraw) {
  if (s.type === "approval") {
    return h("div", { class: "stack", style: "gap:8px", "data-testid": "approval-on-error" },
      h("p", { class: "muted", style: "margin:0;font-size:13px" }, "If this approval fails, the run stops. A run never gets past an approval that nobody gave."),
      s.continue_on_error ? h("div", { class: "warnline" }, icon("alert"), h("span", { style: "flex:1" }, "This step is saved with \"continue if it fails\", which an approval cannot have. The workflow cannot be saved until that is removed.")) : null,
      s.continue_on_error ? h("button", { class: "btn sm", type: "button", id: "st-drop-continue", style: "align-self:flex-start", onclick: () => { delete s.continue_on_error; delete s.fail_at_end; redraw(); } }, "Remove that setting") : null);
  }
  const line = (label, control) => h("div", { class: "row" }, h("span", { style: "flex:1;font-weight:650;font-size:13px" }, label), control);
  const mark = enableSwitch(s.fail_at_end === true, "Still mark the run failed", async (v) => { if (v) s.fail_at_end = true; else delete s.fail_at_end; changed(); });
  // a plain div takes `hidden`; the layout class inside it would override it
  const more = h("div", { "data-testid": "fail-at-end", hidden: !s.continue_on_error }, h("div", { class: "stack", style: "gap:6px" },
    line("…and still mark the run failed", mark),
    h("span", { class: "hint" }, "The later steps run, then the run ends as failed, and a case it opened or joined says so. A later step that reports success should run only when this one succeeded: give it the condition steps." + s.id + ".status is succeeded.")));
  return h("div", { class: "stack", style: "gap:8px" },
    line("Continue the run if this step fails", enableSwitch(!!s.continue_on_error, "Continue on error", async (v) => {
      if (v) s.continue_on_error = true; else { delete s.continue_on_error; delete s.fail_at_end; mark.setAttribute("aria-checked", "false"); }
      more.hidden = !v; changed();
    })),
    more);
}

async function builder(arg) {
  let wf;
  if (arg === "new") wf = S.draft ? JSON.parse(JSON.stringify(S.draft)) : { id: "", name: "", trigger: { hook: sourceHooks()[0] ? sourceHooks()[0].id : "*" }, steps: [] };
  else {
    const w = S.workflows.find((x) => x.id === arg);
    if (!w) return h("div", { class: "board" }, S.countsFailed ? notLoaded("This workflow") : empty("wf", "Workflow not found", "It may have been renamed.", h("a", { class: "btn", href: "#/workflows" }, "All workflows")));
    wf = JSON.parse(JSON.stringify(w.workflow));
  }
  const isNew = arg === "new";
  let idTouched = !isNew || !!wf.id;
  try { secretNames = await api("GET", "/api/secrets"); } catch { secretNames = []; }
  try { packCat = (await api("GET", "/api/packs")).packs || []; } catch { packCat = null; }
  let sel = -1; // -1 = trigger
  let saving = false;

  const canvas = h("div", { class: "canvas", "aria-label": "Workflow canvas" });
  const inspector = h("div", { class: "inspector" });
  const statusPill = h("span", { class: "pill", role: "status", "aria-live": "polite" });
  const errBox = h("div");
  const nameIn = h("input", { class: "input", id: "wf-name", value: wf.name, placeholder: "Name this workflow", "aria-label": "Workflow name", style: "font-size:18px;font-weight:700;max-width:520px",
    oninput: () => { wf.name = nameIn.value; if (!idTouched) { wf.id = slug(wf.name); const idIn = $("#wf-id"); if (idIn) idIn.value = wf.id; } refresh(); } });
  const saveBtn = h("button", { class: "btn primary", type: "button", id: "wf-save", onclick: save, hidden: !can("workflows.write") }, icon("check"), isNew ? "Save and enable" : "Save new version");

  const hookObj = () => S.hooks.find((x) => x.id === wf.trigger.hook);
  function fieldsBefore(i) {
    const list = shapeFields(hookObj()).map((f) => ({ path: f.path, ty: f.types.join("|"), grp: "Event" }));
    if (!list.length) list.push({ path: "event.body", ty: "object", grp: "Event" });
    list.push({ path: "event.id", ty: "string", grp: "Event" }, { path: "event.received_at", ty: "number", grp: "Event" });
    // a step the run can go past may have failed: later conditions can ask whether it did
    wf.steps.slice(0, Math.max(0, i)).forEach((s) => { list.push(...stepFields(s)); if (s.continue_on_error) list.push({ path: `steps.${s.id}.status`, ty: "succeeded, failed or skipped", grp: s.id }); });
    return list;
  }
  function picker(target, i, allowSecrets) {
    let open = false;
    const wrap = h("div", { class: "stack", style: "gap:6px" });
    const btn = h("button", { class: "btn sm ghost", type: "button", "aria-expanded": "false", onclick: () => { open = !open; btn.setAttribute("aria-expanded", String(open)); draw(); } }, icon("plus"), "Insert field");
    const draw = () => {
      if (!open) return wrap.replaceChildren(btn);
      const items = fieldsBefore(i);
      if (allowSecrets) secretNames.forEach((n) => items.push({ path: `secrets.${n}`, ty: "secret · masked", grp: "Secrets" }));
      wrap.replaceChildren(btn, h("div", { class: "picker", role: "list" }, items.map((f) => h("button", { type: "button", role: "listitem", onclick: () => {
        const v = `{{ ${f.path} }}`, el = target();
        const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? el.value.length;
        el.value = el.value.slice(0, a) + v + el.value.slice(b);
        el.dispatchEvent(new Event("input"));
        el.focus(); el.setSelectionRange(a + v.length, a + v.length);
        open = false; btn.setAttribute("aria-expanded", "false"); draw();
      } }, h("span", null, f.path), h("span", { class: "ty", style: f.taint ? "color:var(--untrusted)" : null }, f.ty)))));
    };
    draw();
    return wrap;
  }
  function textField(label, id, value, set, { area = false, i = sel, secrets = false, hint, placeholder } = {}) {
    const el = h(area ? "textarea" : "input", { class: "input" + (area ? "" : " mono"), id, value: value ?? "", placeholder, oninput: () => { set(el.value); refresh(); } });
    if (area) el.value = value ?? "";
    return h("div", { class: "field" }, h("label", { for: id }, label), el, hint ? h("span", { class: "hint" }, hint) : null, picker(() => el, i, secrets));
  }
  function kvEditor(label, obj, set, { i = sel, secrets = false, keyPh = "name", valPh = "value or {{ field }}" } = {}) {
    let rows = Object.entries(obj || {}).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]);
    const box = h("div", { class: "stack", style: "gap:8px" });
    const commit = () => { const o = {}; rows.forEach(([k, v]) => { if (k) o[k] = v; }); set(o); refresh(); };
    const draw = () => box.replaceChildren(h("span", { class: "lbl", style: "font-weight:650;font-size:13px" }, label),
      ...rows.map((r, idx) => {
        const v = h("input", { class: "input mono", value: r[1], placeholder: valPh, "aria-label": `${label} ${idx + 1} value`, oninput: () => { r[1] = v.value; commit(); } });
        return h("div", { class: "stack", style: "gap:4px;padding:8px;border:1px solid var(--line);border-radius:12px" },
          h("div", { class: "row", style: "flex-wrap:nowrap" }, h("input", { class: "input mono", value: r[0], placeholder: keyPh, "aria-label": `${label} ${idx + 1} name`, oninput: (e) => { r[0] = e.target.value; commit(); } }),
            h("button", { class: "btn sm ghost icon", type: "button", "aria-label": "Remove", onclick: () => { rows.splice(idx, 1); commit(); draw(); } }, icon("trash"))),
          v, picker(() => v, i, secrets));
      }),
      h("button", { class: "btn sm", type: "button", "aria-label": "Add to " + label, onclick: () => { rows.push(["", ""]); draw(); } }, icon("plus"), "Add"));
    draw();
    return box;
  }
  function condEditor(get, set, i, idp) {
    const box = h("div", { class: "stack", style: "gap:8px" });
    let rows = exprToRows(get() || "");
    const draw = () => {
      if (rows === null) {
        const t = h("input", { class: "input mono", id: idp + "-raw", value: get() || "", oninput: () => { set(t.value.trim() || undefined); refresh(); } });
        return box.replaceChildren(h("label", { for: idp + "-raw", class: "lbl", style: "font-weight:650;font-size:13px" }, "Condition (advanced expression)"), t,
          h("button", { class: "btn sm", type: "button", onclick: () => { rows = []; set(undefined); refresh(); draw(); } }, "Clear and use the builder"));
      }
      const fields = fieldsBefore(i);
      box.replaceChildren(
        h("span", { class: "lbl", style: "font-weight:650;font-size:13px" }, rows.length ? "Only when all of these are true" : "Runs every time"),
        ...rows.map((r, idx) => {
          const commit = () => { set(rowsToExpr(rows) || undefined); refresh(); };
          const valIn = h("input", { class: "input", value: r.value, "aria-label": "Value", placeholder: "value", disabled: r.op === "exists", oninput: () => { r.value = valIn.value; commit(); } });
          return h("div", { class: "stack", style: "gap:6px;padding:8px;border:1px solid var(--line);border-radius:12px" },
            h("select", { class: "input mono", "aria-label": "Field", onchange: (e) => { r.field = e.target.value; commit(); } },
              (fields.some((f) => f.path === r.field) ? fields : [{ path: r.field }, ...fields]).map((f) => h("option", { value: f.path, selected: f.path === r.field ? "" : null }, f.path))),
            // where the box for the value would be too narrow to read, it takes its own line (with the remove button)
            h("div", { class: "row" },
              h("select", { class: "input", "aria-label": "Comparison", style: "width:auto", onchange: (e) => { r.op = e.target.value; commit(); draw(); } }, OPS.map(([v, l]) => h("option", { value: v, selected: v === r.op ? "" : null }, l))),
              h("div", { class: "row", style: "flex:1;flex-wrap:nowrap;min-width:190px" }, valIn, h("button", { class: "btn sm ghost icon", type: "button", "aria-label": "Remove condition", onclick: () => { rows.splice(idx, 1); commit(); draw(); } }, icon("trash")))));
        }),
        h("div", { class: "row" }, h("button", { class: "btn sm", type: "button", onclick: () => { rows.push({ field: (fields[0] || { path: "event.body" }).path, op: "==", value: "" }); draw(); } }, icon("plus"), "Add condition"),
          h("button", { class: "linkbtn", type: "button", style: "font-size:12.5px", onclick: () => { rows = null; draw(); } }, "Write an expression")));
    };
    draw();
    return box;
  }

  // Human-task form on an approval: typed fields the approver fills in (validated by the server before the run resumes).
  // Later steps read them as steps.<id>.output.input.<field>; they are human-entered, so not tainted.
  function formEditor(s) {
    const TYPES = [["string", "Text"], ["number", "Number"], ["boolean", "Yes / no"], ["enum", "One of a list"]];
    const box = h("div", { class: "stack", style: "gap:8px" });
    const rows = Object.entries((s.form && s.form.properties) || {}).map(([k, p]) => ({ k, def: p, t: Array.isArray(p.enum) ? "enum" : formKind(p), opts: (p.enum || []).join(", "), req: ((s.form && s.form.required) || []).includes(k) }));
    const commit = () => {
      const ok = rows.filter((r) => /^[a-z][a-z0-9_]{0,39}$/.test(r.k));
      if (!ok.length) delete s.form;
      else s.form = formSchema(s.form, ok, builderField);
      refresh();
    };
    const draw = () => add((box.replaceChildren(), box), [h("span", { class: "lbl", style: "font-weight:650;font-size:13px" }, s.type === "ask" ? "What the person fills in" : "Ask the approver for input (optional)"),
      ...rows.map((r, idx) => {
        const opts = h("input", { class: "input", value: r.opts, placeholder: "low, medium, high", "aria-label": `Field ${idx + 1} choices`, hidden: r.t !== "enum", oninput: () => { r.opts = opts.value; commit(); } });
        // a name the form cannot use is left out of what gets saved: say so on the row, never drop it quietly
        const nameProblem = () => !r.k ? "" : !/^[a-z][a-z0-9_]{0,39}$/.test(r.k) ? "Left out: a field name is lowercase letters, digits and _, starting with a letter." : rows.some((o) => o !== r && o.k === r.k) ? "Two fields have this name, so only one is saved." : "";
        const warn = h("span", { class: "hint", role: "status", "data-testid": "field-name-problem", style: "color:var(--bad)" }, nameProblem());
        return h("div", { class: "stack", style: "gap:6px;padding:8px;border:1px solid var(--line);border-radius:12px" },
          h("div", { class: "row", style: "flex-wrap:nowrap" },
            h("input", { class: "input mono", value: r.k, placeholder: "field_name", "aria-label": `Field ${idx + 1} name`, oninput: (e) => { r.k = e.target.value; warn.textContent = nameProblem(); commit(); } }),
            h("select", { class: "input", style: "width:auto", "aria-label": `Field ${idx + 1} type`, onchange: (e) => { r.t = e.target.value; commit(); draw(); } }, TYPES.map(([v, l]) => h("option", { value: v, selected: v === r.t ? "" : null }, l))),
            h("button", { class: "btn sm ghost icon", type: "button", "aria-label": `Remove field ${idx + 1}`, onclick: () => { rows.splice(idx, 1); commit(); draw(); } }, icon("trash"))),
          warn, opts,
          h("label", { class: "row", style: "gap:6px;font-size:13px" }, h("input", { type: "checkbox", checked: r.req, onchange: (e) => { r.req = e.target.checked; commit(); } }), "Required"));
      }),
      h("button", { class: "btn sm", type: "button", onclick: () => { rows.push({ k: "", t: "string", opts: "", req: true }); draw(); } }, icon("plus"), "Add a field"),
      rows.length ? h("span", { class: "hint" }, "Later steps read the answers as ", h("span", { class: "mono" }, s.type === "ask" ? "steps.<wait step>.output.answer.<field>" : `steps.${s.id}.output.input.<field>`), ". Typed by a person, so they are not treated as AI data.") : null]);
    draw();
    return box;
  }
  // Pack action: pick pack and action from the loaded catalog; one field per input in the action's schema.
  function actionForm(s) {
    if (!packCat || !packCat.length) return [h("div", { class: "warnline" }, icon("library"), "No integration packs are loaded on this server.")];
    const cur = packAction(s.action);
    const packSel = h("select", { class: "input", id: "st-pack", onchange: () => { const p = packCat.find((k) => k.id === packSel.value); s.action = p ? p.id + "." + Object.keys(p.actions)[0] : ""; s.input = {}; refresh(true); } },
      h("option", { value: "" }, "Pick a pack…"), [...packCat].sort((a, b) => a.name.localeCompare(b.name)).map((k) => h("option", { value: k.id, selected: cur && cur.pack.id === k.id ? "" : null }, `${k.name} (${k.category || "pack"})`)));
    const out = [h("div", { class: "field" }, h("label", { for: "st-pack" }, "Integration"), packSel)];
    if (!cur) return out;
    const actSel = h("select", { class: "input", id: "st-action", onchange: () => { s.action = cur.pack.id + "." + actSel.value; s.input = {}; refresh(true); } },
      Object.entries(cur.pack.actions).map(([n, a]) => h("option", { value: n, selected: n === cur.name ? "" : null }, a.title || n)));
    out.push(h("div", { class: "field" }, h("label", { for: "st-action" }, "Action"), actSel, cur.action.description ? h("span", { class: "hint" }, cur.action.description) : null));
    if (cur.action.requires_approval) out.push(h("div", { class: "warnline" }, icon("approve"), "Acts on a live system: the run must pass an “Ask a human” step first."));
    const sch = cur.action.input_schema || {}, req = new Set(sch.required || []);
    s.input = s.input || {};
    Object.entries(sch.properties || {}).forEach(([k, p]) => {
      const fid = "st-in-" + k, lbl = k.replace(/_/g, " ") + (req.has(k) ? " (required)" : "");
      const set = (v) => { if (v === "" || v === undefined) delete s.input[k]; else s.input[k] = v; };
      if (p.type === "boolean") out.push(h("div", { class: "row" }, h("span", { style: "flex:1;font-weight:650;font-size:13px" }, lbl), enableSwitch(s.input[k] === true, k, async (v) => { set(v || undefined); refresh(); })));
      else if (Array.isArray(p.enum)) {
        const es = h("select", { class: "input", id: fid, onchange: () => { set(es.value === "" ? undefined : p.enum.find((x) => String(x) === es.value)); refresh(); } }, h("option", { value: "" }, req.has(k) ? "Pick one…" : "(not set)"), p.enum.map((x) => h("option", { value: String(x), selected: s.input[k] === x ? "" : null }, String(x))));
        out.push(h("div", { class: "field" }, h("label", { for: fid }, lbl), es, p.description ? h("span", { class: "hint" }, p.description) : null));
      } else {
        const num = p.type === "number" || p.type === "integer";
        const shown = typeof s.input[k] === "string" ? s.input[k] : s.input[k] === undefined ? "" : JSON.stringify(s.input[k]);
        const long = h("span", { class: "hint", role: "alert", style: "color:var(--bad)", "data-testid": "too-long" });
        const sayLong = (v) => { const bad = tooLongFor(p.type, v); long.textContent = bad ? TOO_LONG_WORDS : ""; long.style.display = bad ? "" : "none"; };
        sayLong(shown);
        const field = textField(lbl, fid, shown, (v) => { set(actionValue(p.type, v)); sayLong(v); }, { hint: [p.description, num ? "a number" : null, p.maxLength ? `up to ${p.maxLength} characters` : null].filter(Boolean).join(" · ") || undefined });
        field.querySelector("input").after(long); // under the box, not under the "Insert field" button
        out.push(field);
      }
    });
    out.push(h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "Reaches only ", h("span", { class: "mono" }, (cur.pack.egress_hosts || []).join(", ") || "its declared hosts"), cur.pack.configured ? "." : ". This pack is not configured yet: an admin sets its secrets before it can run."));
    return out;
  }
  function summary(s) {
    switch (s.type) {
      case "ai": return s.instruction || "No instruction yet";
      case "approval": return s.message || "No question yet";
      case "ask": return s.title || "No title yet";
      case "wait": return s.task !== undefined ? "Until the form is answered" : `${s.seconds ?? 60} seconds`;
      case "http": return `${s.method || "GET"} ${s.url || "no URL yet"}`;
      case "case": return `${s.title || "Untitled"} · ${s.severity || "medium"}`;
      case "set": return Object.keys(s.vars || {}).join(", ") || "Nothing yet";
      case "log": return s.message || "Empty";
      case "action": { const a = packAction(s.action); return a ? `${a.pack.name} · ${a.action.title || a.name}` : s.action || "Pick an action"; }
      default: return s.type;
    }
  }
  function newStep(type) {
    let n = 1; const base = { ai: "ask-ai", approval: "approve", ask: "form", wait: "pause", case: "case", http: "call", set: "remember", log: "note", action: "act" }[type];
    while (wf.steps.some((s) => s.id === (n === 1 ? base : base + "-" + n))) n++;
    const id = n === 1 ? base : base + "-" + n;
    if (type === "ai") return { id, type, instruction: "Summarize this event and rate its severity. Reply as JSON with summary and severity.", input: "{{ event.body }}", expect_keys: ["summary", "severity"] };
    if (type === "approval") return { id, type, message: "Continue?" };
    // the server refuses an ask without a form, so a new one starts with a field that already saves
    if (type === "ask") return { id, type, title: "We need one thing from you", message: "", ttl_s: 86400, form: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] } };
    if (type === "wait") return { id, type, seconds: 60 };
    if (type === "case") return { id, type, title: "", severity: "medium", tags: [] };
    if (type === "http") return { id, type, method: "POST", url: "", headers: {}, body: {} };
    if (type === "set") return { id, type, vars: {} };
    if (type === "action") return { id, type, action: "", input: {} };
    return { id, type, message: "" };
  }
  function addAt(pos) {
    let close;
    const grid = h("div", { class: "typegrid" }, STEP_ORDER.map((t) => h("button", { type: "button", class: "typecard t-" + t, onclick: () => { wf.steps.splice(pos, 0, newStep(t)); sel = pos; close(); refresh(true); } },
      h("span", { class: "ico" }, icon(STEP_META[t].ic)), h("b", null, STEP_META[t].label), h("small", null, STEP_META[t].d))));
    close = modal("Add a step", grid);
  }

  function drawCanvas(L) {
    const flow = h("div", { class: "flow" });
    const trig = h("div", { class: "node t-trigger" + (sel === -1 ? " sel" : "") + (L.trigger.length ? " has-err" : "") },
      h("button", { class: "node-h", type: "button", "aria-pressed": sel === -1 ? "true" : "false", onclick: () => { sel = -1; refresh(true); } },
        h("span", { class: "ico" }, icon("hook")), h("span", { class: "tx" }, h("b", null, isScheduled(wf.trigger) ? "On a schedule: " + (wf.trigger.schedule || "not set") + " (UTC)" : "When an event arrives on " + hookName(wf.trigger.hook)), h("small", null, wf.trigger.when ? "only if " + wf.trigger.when : isScheduled(wf.trigger) ? "every time it fires" : "every event"))),
      L.trigger.map((x) => h("p", { class: "issue" }, x)));
    flow.append(trig);
    let tainted = false;
    const addWire = (pos) => flow.append(h("div", { class: "wire" + (tainted ? " tainted" : "") }, h("button", { class: "add", type: "button", "aria-label": `Add a step at position ${pos + 1}`, onclick: () => addAt(pos) }, icon("plus"))));
    wf.steps.forEach((s, i) => {
      addWire(i);
      const m = STEP_META[s.type] || { label: s.type, ic: "dot" };
      const issues = L.steps[i], warns = L.warn[i];
      flow.append(h("div", { class: "node t-" + s.type + (sel === i ? " sel" : "") + (issues.length ? " has-err" : ""), "data-step": s.id },
        h("div", { class: "row", style: "flex-wrap:nowrap;gap:0" },
          h("button", { class: "node-h", type: "button", "aria-pressed": sel === i ? "true" : "false", onclick: () => { sel = i; refresh(true); } },
            h("span", { class: "ico" }, icon(m.ic)), h("span", { class: "tx" }, h("b", null, `${i + 1}. ${m.label}`, s.when ? h("span", { class: "b", style: "margin-left:6px" }, "if") : null), h("small", null, summary(s)))),
          h("div", { class: "node-tools" },
            h("button", { class: "btn sm ghost icon", type: "button", "aria-label": `Move step ${i + 1} up`, disabled: i === 0, onclick: () => { [wf.steps[i - 1], wf.steps[i]] = [wf.steps[i], wf.steps[i - 1]]; sel = i - 1; refresh(true); } }, icon("up")),
            h("button", { class: "btn sm ghost icon", type: "button", "aria-label": `Move step ${i + 1} down`, disabled: i === wf.steps.length - 1, onclick: () => { [wf.steps[i + 1], wf.steps[i]] = [wf.steps[i], wf.steps[i + 1]]; sel = i + 1; refresh(true); } }, icon("down")),
            h("button", { class: "btn sm ghost icon", type: "button", "aria-label": `Delete step ${i + 1}`, onclick: () => { wf.steps.splice(i, 1); sel = Math.min(sel, wf.steps.length - 1); refresh(true); } }, icon("trash")))),
        issues.map((x) => h("p", { class: "issue" }, x)), warns.map((x) => h("p", { class: "issue w" }, x)),
        issues.some((x) => x.includes("without a human approval")) ? h("div", { style: "padding:0 14px 12px" }, h("button", { class: "btn sm", type: "button", onclick: () => { const st = newStep("approval"); st.message = "Send this request?"; wf.steps.splice(i, 0, st); sel = i; refresh(true); } }, icon("approve"), "Add an approval before it")) : null));
      if (aiSources(s).length) tainted = true;
      if (s.type === "approval" && !s.when) tainted = false;
    });
    flow.append(h("div", { class: "wire" + (tainted ? " tainted" : "") }), h("button", { class: "btn", type: "button", id: "add-step", style: "align-self:center", onclick: () => addAt(wf.steps.length) }, icon("plus"), wf.steps.length ? "Add a step" : "Add the first step"));
    canvas.replaceChildren(flow);
  }

  function drawInspector() {
    const card = h("div", { class: "card stack" });
    if (sel === -1) {
      const idIn = h("input", { class: "input mono", id: "wf-id", value: wf.id, readonly: isNew ? null : "", oninput: () => { idTouched = true; wf.id = idIn.value; refresh(); } });
      card.append(h("div", { class: "row" }, h("span", { class: "dot", style: "width:32px;height:32px;border-radius:10px;display:grid;place-items:center;background:var(--info-bg);color:var(--info)" }, icon("hook")), h("h2", null, "Trigger")),
        h("div", { class: "field" }, h("label", { for: "wf-hook" }, "What starts it?"),
          h("select", { class: "input", id: "wf-hook", onchange: (e) => {
            // the engine takes one or the other, never both
            if (e.target.value === "@schedule") { delete wf.trigger.hook; wf.trigger.schedule = "0 2 * * *"; } else { delete wf.trigger.schedule; wf.trigger.hook = e.target.value; }
            refresh(true); } },
            sourceHooks(wf.trigger.hook).map((x) => h("option", { value: x.id, selected: x.id === wf.trigger.hook ? "" : null }, x.name + (x.canary ? " (decoy: never starts a run)" : ""))), h("option", { value: "*", selected: wf.trigger.hook === "*" ? "" : null }, "Any hook (*)"),
            h("option", { value: "@schedule", selected: isScheduled(wf.trigger) ? "" : null }, "A schedule (no event needed)")),
          sourceHooks().length ? null : h("span", { class: "hint" }, "No hooks yet. ", h("button", { class: "linkbtn", type: "button", onclick: () => openWizard() }, "Connect a tool"), " so the builder can learn its fields.")),
        isScheduled(wf.trigger) ? h("div", { class: "field" }, h("label", { for: "wf-cron" }, "Schedule, in UTC"),
          h("input", { class: "input mono", id: "wf-cron", value: wf.trigger.schedule, maxlength: "100", spellcheck: "false", autocomplete: "off", oninput: (e) => { wf.trigger.schedule = e.target.value; refresh(); } }),
          h("span", { class: "hint" }, "Five fields: minute, hour, day of month, month, day of week. \"0 2 * * *\" is 02:00 every day; \"*/15 * * * *\" is every 15 minutes. After downtime a missed time runs once.")) : "", // a native append would print "null"
        condEditor(() => wf.trigger.when, (v) => { if (v) wf.trigger.when = v; else delete wf.trigger.when; }, 0, "trig"),
        h("div", { class: "field" }, h("label", { for: "wf-id" }, "Workflow id"), idIn, h("span", { class: "hint" }, isNew ? "Generated from the name. Used in URLs and the audit log." : "Fixed once saved. Duplicate the workflow to change it.")));
      // Rate limits (optional): a runaway sender or loop cannot flood the pipeline or a downstream tool.
      const setLim = (k, raw) => {
        const v = raw.trim(); wf.limits = { ...(wf.limits || {}) };
        if (v === "") delete wf.limits[k]; else wf.limits[k] = Number(v);
        if (!wf.limits.max_runs_per_minute && !wf.limits.max_actions_per_hour) delete wf.limits; else if (!wf.limits.on_limit) wf.limits.on_limit = "skip";
        refresh();
      };
      const lim = wf.limits || {};
      card.append(h("fieldset", { class: "stack", style: "border:0;padding:0;margin:0;gap:8px", "data-limits": "" }, h("legend", { class: "lbl" }, "Limits (optional)"),
        h("div", { class: "fieldrow" },
          h("div", { class: "field" }, h("label", { for: "wf-lim-run" }, "Runs per minute"), h("input", { class: "input", id: "wf-lim-run", type: "number", min: "1", max: "10000", step: "1", value: lim.max_runs_per_minute ?? "", placeholder: "no limit", oninput: (e) => setLim("max_runs_per_minute", e.target.value) })),
          h("div", { class: "field" }, h("label", { for: "wf-lim-act" }, "Actions per hour"), h("input", { class: "input", id: "wf-lim-act", type: "number", min: "1", max: "1000000", step: "1", value: lim.max_actions_per_hour ?? "", placeholder: "no limit", oninput: (e) => setLim("max_actions_per_hour", e.target.value) }))),
        h("div", { class: "field" }, h("label", { for: "wf-lim-on" }, "When a limit is hit"),
          h("select", { class: "input", id: "wf-lim-on", onchange: (e) => { if (wf.limits) wf.limits.on_limit = e.target.value; refresh(); } }, [["skip", "Skip the extra runs"], ["pause", "Pause them until there is room"]].map(([v, l]) => h("option", { value: v, selected: ((wf.limits && wf.limits.on_limit) || "skip") === v ? "" : null }, l))), h("span", { class: "hint" }, "Applies once a limit above is set."))));
      card.append(egressEditor(wf, () => refresh(true)));
    } else {
      const s = wf.steps[sel], m = STEP_META[s.type] || { label: s.type, ic: "dot", d: "" }, i = sel;
      const sid = h("input", { class: "input mono", id: "st-id", value: s.id, oninput: () => { s.id = sid.value; refresh(); } });
      card.append(h("div", { class: "row t-" + s.type }, h("span", { class: "dot", style: "width:32px;height:32px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--c) 14%,var(--card));color:var(--c)" }, icon(m.ic)), h("h2", null, m.label)),
        h("p", { class: "muted", style: "margin:0;font-size:13px" }, m.d));
      if (s.type === "ai") {
        card.append(textField("What should the AI do?", "st-instr", s.instruction, (v) => { s.instruction = v; }, { area: true }),
          textField("What data does it read?", "st-input", s.input, (v) => { if (v) s.input = v; else delete s.input; }, { hint: "Pseudonymized before it leaves: emails, IPs and tokens are replaced with stable placeholders." }));
        const keys = h("input", { class: "input mono", id: "st-keys", value: (s.expect_keys || []).join(", "), oninput: () => { s.expect_keys = keys.value.split(",").map((x) => x.trim()).filter(Boolean); refresh(); } });
        card.append(h("div", { class: "field" }, h("label", { for: "st-keys" }, "Answer must include (JSON keys)"), keys, h("span", { class: "hint" }, "The step fails if the answer lacks one, so later steps can rely on them.")),
          h("div", { class: "row" }, h("span", { style: "flex:1;font-weight:650;font-size:13px" }, "Pseudonymize personal data"), enableSwitch(s.redact !== false, "Pseudonymize personal data", async (v) => { if (v) delete s.redact; else s.redact = false; refresh(); })),
          h("div", { class: "untrusted" }, h("div", { class: "ub" }, icon("shield"), "Untrusted by design"), h("p", { style: "margin:0;padding:10px 12px;font-size:13px" }, "Anything this step returns is tainted. A later API call that uses it is blocked unless a human approves after this step.")));
      } else if (s.type === "approval") {
        card.append(textField("Question for the approver", "st-msg", s.message, (v) => { s.message = v; }, { area: true, hint: "Show the facts they need. Fields are filled in when the run reaches this step." }), formEditor(s));
      } else if (s.type === "ask") {
        const ttl = h("select", { class: "input", id: "st-ttl", style: "width:auto", onchange: () => { s.ttl_s = Number(ttl.value); refresh(); } }, [[3600, "1 hour"], [86400, "1 day"], [259200, "3 days"], [604800, "7 days"]].map(([v, l]) => h("option", { value: v, selected: v === (s.ttl_s || 86400) ? "" : null }, l)));
        card.append(textField("Form title", "st-ask-title", s.title, (v) => { s.title = v; }), textField("Message", "st-ask-msg", s.message, (v) => { s.message = v; }, { area: true, hint: "What the person reads above the form." }),
          h("div", { class: "field" }, h("label", { for: "st-ttl" }, "The link works for"), ttl, h("span", { class: "hint" }, "It is single-use and expires. Send it in a later step with {{ steps." + s.id + ".output.url }}.")), formEditor(s));
      } else if (s.type === "wait") {
        const asks = wf.steps.slice(0, i).filter((x) => x.type === "ask");
        const mode = h("select", { class: "input", id: "st-wmode", style: "width:auto", onchange: () => { if (mode.value === "form") { s.task = asks[0] ? `{{ steps.${asks[0].id}.output.task_id }}` : ""; delete s.seconds; } else { delete s.task; s.seconds = 60; } refresh(true); } },
          [["time", "A set time"], ["form", "Until a form is answered"]].map(([v, l]) => h("option", { value: v, selected: (v === "form") === (s.task !== undefined) ? "" : null }, l)));
        card.append(h("div", { class: "field" }, h("label", { for: "st-wmode" }, "Wait for"), mode));
        if (s.task !== undefined) {
          const pick = h("select", { class: "input", id: "st-wtask", onchange: () => { s.task = pick.value; refresh(); } }, h("option", { value: "" }, "Pick a form…"), asks.map((x) => h("option", { value: `{{ steps.${x.id}.output.task_id }}`, selected: s.task === `{{ steps.${x.id}.output.task_id }}` ? "" : null }, x.title ? `${x.id}: ${x.title}` : x.id)));
          card.append(h("div", { class: "field" }, h("label", { for: "st-wtask" }, "Which form"), pick, h("span", { class: "hint" }, "The run resumes when the person answers, or the link expires. The answer is then in steps.<wait>.output.answer.")));
        } else card.append(textField("Seconds", "st-wsec", String(s.seconds ?? 60), (v) => { const n = Number(v); s.seconds = Number.isFinite(n) && v.trim() !== "" ? n : v; }, { hint: "Up to the server limit. A number or a {{ field }}." }));
      } else if (s.type === "case") {
        card.append(textField("Case title", "st-title", s.title, (v) => { s.title = v; }));
        const sev = h("select", { class: "input", id: "st-sev", onchange: () => { s.severity = sev.value; refresh(); } },
          [...new Set(["low", "medium", "high", "critical", s.severity || "medium"])].map((v) => h("option", { value: v, selected: v === (s.severity || "medium") ? "" : null }, v.includes("{{") ? "from field: " + v : v)));
        card.append(h("div", { class: "field" }, h("label", { for: "st-sev" }, "Severity"), sev,
          h("div", { class: "chips" }, fieldsBefore(i).filter((f) => /sev|priority|level/i.test(f.path)).slice(0, 4).map((f) => h("button", { type: "button", class: "chip", style: "font-size:12px", onclick: () => { s.severity = `{{ ${f.path} }}`; refresh(true); } }, "use " + f.path.split(".").slice(-2).join("."))))),
          textField("Tags (comma separated)", "st-tags", (s.tags || []).join(", "), (v) => { s.tags = v.split(",").map((x) => x.trim()).filter(Boolean); }));
      } else if (s.type === "http") {
        const meth = h("select", { class: "input", id: "st-method", style: "width:auto", onchange: () => { s.method = meth.value; refresh(); } }, ["GET", "POST", "PUT", "PATCH", "DELETE"].map((v) => h("option", { value: v, selected: v === (s.method || "GET") ? "" : null }, v)));
        add(card, [h("div", { class: "field" }, h("label", { for: "st-method" }, "Method"), meth),
          textField("URL", "st-url", s.url, (v) => { s.url = v; }, { placeholder: "https://api.example.com/alerts", hint: "Private and cloud-metadata addresses are refused at connect time." }),
          kvEditor("Headers", s.headers, (o) => { s.headers = o; }, { secrets: true, keyPh: "authorization", valPh: "Bearer {{ secrets.NAME }}" }),
          kvEditor("Body fields (sent as JSON)", typeof s.body === "object" && s.body ? s.body : {}, (o) => { s.body = o; }, { secrets: false }),
          h("div", { class: "row" }, h("span", { style: "flex:1;font-weight:650;font-size:13px" }, "Keep going on a non-2xx response"), enableSwitch(s.allow_failure === true, "Allow failure", async (v) => { if (v) s.allow_failure = true; else delete s.allow_failure; refresh(); })),
          secretNames.length ? null : h("span", { class: "hint" }, "Store API keys under ", h("a", { href: "#/settings" }, "Settings"), "; they are sealed and only HTTP steps can use them.")]);
      } else if (s.type === "set") {
        card.append(kvEditor("Values", s.vars, (o) => { s.vars = o; }, { keyPh: "name", valPh: "{{ event.body.user }}" }));
      } else if (s.type === "log") {
        card.append(textField("Message", "st-msg", s.message, (v) => { s.message = v; }, { area: true }));
      } else if (s.type === "action") {
        card.append(...actionForm(s));
      }
      card.append(h("details", { class: "io" }, h("summary", null, "Conditions and error handling"),
        h("div", { class: "stack", style: "margin-top:10px" },
          condEditor(() => s.when, (v) => { if (v) s.when = v; else delete s.when; }, i, "st"),
          errorHandling(s, () => refresh(), () => refresh(true)),
          h("div", { class: "field" }, h("label", { for: "st-id" }, "Step id"), sid, h("span", { class: "hint" }, "Later steps refer to this step's output as steps." + s.id + ".output")))));
    }
    card.append(h("details", { class: "io" }, h("summary", null, "View as JSON (read-only)"), h("pre", { class: "code", id: "wf-json" }, JSON.stringify(wf, null, 2))));
    inspector.replaceChildren(card);
  }

  function refresh(structural = false) {
    const L = lint(wf);
    statusPill.className = "pill " + (L.count ? "warn" : "ok");
    statusPill.replaceChildren(h("i"), L.count ? plural(L.count, "issue") : "Ready to save");
    errBox.replaceChildren(L.wf.length ? h("ul", { class: "errlist" }, L.wf.map((x) => h("li", null, x))) : "");
    drawCanvas(L);
    if (structural) drawInspector();
    else { const j = $("#wf-json"); if (j) j.textContent = JSON.stringify(wf, null, 2); }
    saveBtn.disabled = saving;
    if (isNew) S.draft = wf;
  }
  async function save() {
    const L = lint(wf);
    if (L.count) { toast("Not yet", `Fix ${plural(L.count, "issue")} first. They are marked in red.`, "warn", "alert"); return; }
    saving = true; refresh();
    try {
      const r = await api("POST", "/api/workflows", wf);
      // the server keeps a workflow switched off while it is not ready (unconfigured pack, unset secret): say why
      if (r.enabled === false && r.readiness && !r.readiness.ready) modal(`Saved v${r.version}, switched off`, h("div", { class: "stack" },
        h("p", { class: "muted", style: "margin:0" }, "It cannot run until everything below is green. Then switch it on from the Workflows page."), readinessList(r.readiness)));
      else if (hasWarnings(r.readiness)) modal(`Saved v${r.version}${r.enabled === false ? ", switched off" : " and enabled"}`, h("div", { class: "stack" }, readinessWarnings(r.readiness)));
      else toast("Saved", `${wf.name} is v${r.version}${r.enabled === false ? ", switched off" : " and enabled"}.`, "ok", "check");
      S.draft = null; await refreshCounts();
      if (isNew) go("workflows", wf.id); else render();
    } catch (e) {
      const errs = (e.body && e.body.errors) || [e.message];
      errBox.replaceChildren(h("ul", { class: "errlist" }, errs.map((x) => h("li", null, x))));
    } finally { saving = false; saveBtn.disabled = false; }
  }

  // PAR-5 simulate-before-enable: replay this draft (and the saved version, if any) over the hook's recent events, as dry runs.
  async function simulate() {
    const L = lint(wf);
    if (L.count) return toast("Fix the issues first", `${plural(L.count, "issue")} would make the replay meaningless.`, "warn", "alert");
    const out = h("div", { class: "stack", role: "status", "aria-live": "polite" }, h("p", { class: "muted", style: "margin:0" }, "Replaying recent events…"));
    modal(isNew ? "Replay history" : "What would change?", h("div", { class: "stack" },
      h("p", { class: "muted", style: "margin:0" }, "Runs this draft over the last 20 events of its hook" + (isNew ? "" : ", next to the saved version") + ". Everything is simulated: nothing is sent, no case opens. AI steps do ask the model."), out), { wide: true });
    let r;
    try { r = await api("POST", "/api/workflows/simulate", { workflow: wf, limit: 20 }); }
    catch (e) { return out.replaceChildren(e.status === 404 ? h("div", { class: "warnline" }, "This server cannot replay history yet. Use “Test on an event”.") : h("ul", { class: "errlist" }, ((e.body && e.body.errors) || [e.message]).map((x) => h("li", null, x)))); }
    if (!r.events) return out.replaceChildren(h("div", { class: "warnline" }, "No stored events on this hook yet. Send a sample first."));
    const m = r.summary, live = r.live_version !== null;
    const path = (x) => !x ? "—" : !x.triggered ? "not triggered" : `${String(x.outcome).replace(/_/g, " ")} · ${x.path.length} steps${x.requests.length ? " · " + plural(x.requests.length, "request") : ""}`;
    out.replaceChildren(
      h("div", { class: "pipe", role: "group", "aria-label": "Replay summary", style: "grid-template-columns:repeat(auto-fit,minmax(150px,1fr))" },
        [["Events replayed", r.events], ["Draft would trigger", m.draft_triggered], live ? ["Saved version triggers", m.live_triggered] : null, ["Draft would fail", m.draft_failed], live ? ["Outcomes that change", m.changed] : null].filter(Boolean)
          .map(([k, v]) => h("div", { class: "card flat", style: "padding:12px 14px" }, h("div", { class: "muted", style: "font-size:12px" }, k), h("b", { style: "font-size:22px" }, String(v))))),
      h("div", { class: m.draft_failed ? "warnline" : "okline" }, live ? (m.changed ? `${plural(m.changed, "event")} would be handled differently than today.` : "Same behaviour as the saved version on every replayed event.") : `${m.draft_triggered} of ${r.events} recent events would start it.`),
      h("div", { class: "tbl-wrap" }, h("table", null,
        h("thead", null, h("tr", null, h("th", { scope: "col" }, "Event"), live ? h("th", { scope: "col" }, "Saved version") : null, h("th", { scope: "col" }, "This draft"), h("th", { scope: "col", class: "hide-sm" }, "Would send"))),
        h("tbody", null, r.rows.map((x) => h("tr", { class: x.changed && live ? "changed" : null },
          h("td", null, h("span", { class: "mono", style: "font-size:12px" }, short(x.event_id, 12)), h("div", { class: "muted", style: "font-size:12px" }, ago(x.received_at))),
          live ? h("td", null, path(x.live)) : null,
          h("td", null, path(x.draft), x.changed && live ? h("span", { class: "b warn", style: "margin-left:6px" }, "changed") : null, x.draft.error ? h("div", { class: "why", style: "color:var(--bad)" }, explainFailure(x.draft.error)) : null),
          h("td", { class: "hide-sm mono", style: "font-size:12px;overflow-wrap:anywhere" }, x.draft.requests.join(", ") || "—")))))));
  }
  async function dryRun() {
    const L = lint(wf);
    if (L.count) return toast("Fix the issues first", `${plural(L.count, "issue")} would make the test meaningless.`, "warn", "alert");
    let evs = [];
    const from = isScheduled(wf.trigger) ? "schedule" : wf.trigger.hook;
    try { evs = await api("GET", "/api/events?limit=10" + (from && from !== "*" ? "&hook=" + encodeURIComponent(from) : "")); } catch (e) { return fail(e); }
    if (!evs.length) return toast("No events to test on", isScheduled(wf.trigger) ? "No schedule has fired on this install yet, so there is no event to test on." : "Send a sample to the trigger hook first.", "warn", "event");
    const sel = h("select", { class: "input", id: "dr-event" }, evs.map((e) => h("option", { value: e.id }, `${ago(e.received_at)} · ${hookName(e.hook_id)} · ${short(e.id, 12)}`)));
    const out = h("div", { class: "stack", role: "status", "aria-live": "polite" });
    const go2 = async () => {
      out.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "Simulating…"));
      try {
        const r = await api("POST", "/api/workflows/dry-run", { workflow: wf, event_id: sel.value });
        out.replaceChildren(...dryRunView(r));
      } catch (e) { out.replaceChildren(h("ul", { class: "errlist" }, h("li", null, e.message))); }
    };
    modal("Test on a real event", h("div", { class: "stack" },
      h("p", { class: "muted", style: "margin:0" }, "Runs this draft against a stored event with every outbound call and case mocked. Safe to repeat."),
      h("div", { class: "field" }, h("label", { for: "dr-event" }, "Event"), sel),
      h("button", { class: "btn primary", type: "button", style: "align-self:flex-start", onclick: go2 }, icon("run"), "Simulate"), out), { wide: true });
  }
  const w = S.workflows.find((x) => x.id === arg);
  const head = h("div", { class: "page-head" },
    h("div", { class: "t" }, h("h1", { class: "sr" }, isNew ? "New workflow" : "Edit workflow"), nameIn,
      h("p", null, isNew ? "Pick a trigger, then add steps. Click a step to edit it; everything validates as you type." : `Version ${w.version}, updated ${ago(w.updated_at)}. Saving creates a new version; running runs keep theirs.`)),
    h("div", { class: "acts" }, statusPill,
      isNew ? null : h("button", { class: "btn", type: "button", onclick: () => { S.draft = { ...JSON.parse(JSON.stringify(wf)), id: wf.id + "-copy", name: wf.name + " (copy)" }; go("workflows", "new"); } }, icon("copy"), "Duplicate"),
      isNew ? h("button", { class: "btn ghost", type: "button", onclick: () => { S.draft = null; go("workflows"); } }, "Discard") : null,
      can("workflows.write") ? h("button", { class: "btn", type: "button", id: "wf-dry", onclick: dryRun }, icon("run"), "Test on an event") : null,
      can("workflows.write") ? h("button", { class: "btn", type: "button", id: "wf-sim", onclick: simulate }, icon("replay"), isNew ? "Replay history" : "What would change?") : null,
      saveBtn));
  refresh(true);
  const ro = can("workflows.write") ? null : h("div", { class: "warnline", style: "margin-bottom:12px" }, icon("shield"), `Read-only: your role (${S.me && S.me.role}) can explore this workflow but not save changes.`);
  return h("div", null, head, ro, errBox, h("div", { class: "builder" }, canvas, inspector));
}

// A dry run's result: outcome line plus the step timeline. Shared by the builder and the Library's "Try it".
function dryRunView(r) {
  return [
    h("div", { class: r.outcome === "succeeded" ? "okline" : "warnline" }, `Outcome: ${String(r.outcome).replace(/_/g, " ")}${r.error ? " · " + explainFailure(r.error) : ""}. Nothing was sent and no case was created.`),
    h("ol", { class: "timeline" }, r.steps.map((s, i) => h("li", { class: "tl " + s.status },
      h("span", { class: "ic", "aria-hidden": "true" }, icon({ succeeded: "check", failed: "x", skipped: "skip", waiting_approval: "wait" }[s.status] || "dot")),
      h("div", { class: "body" }, h("div", { class: "row" }, h("b", null, `${i + 1}. ${(STEP_META[s.type] || { label: s.type }).label}`), h("span", { class: "mono muted", style: "font-size:12px" }, s.id), statusBadge(s.status)),
        s.note ? h("div", { class: "why" }, s.note) : null, s.error ? h("div", { class: "why", style: "color:var(--bad)" }, explainFailure(s.error)) : null,
        [clippedLine(clippedFields(s.input), true), dryPlaceholderLine(s.input)].filter(Boolean).map((line) => h("div", { class: "why", style: "overflow-wrap:anywhere", "data-testid": "dry-note" }, line)),
        s.input !== undefined ? h("details", { class: "io" }, h("summary", null, "Would send / use"), h("pre", { class: "code" }, pretty(s.input))) : null,
        s.output !== undefined ? h("details", { class: "io" }, h("summary", null, "Would produce"), h("pre", { class: "code" }, pretty(s.output))) : null)))),
  ];
}

// AI-5: describe a workflow in words; the server drafts it from the hook's learned shape and saves it SWITCHED OFF.
function draftWithAi() {
  const hk = h("select", { class: "input", id: "ad-hook" }, sourceHooks().map((x) => h("option", { value: x.id }, x.name)));
  const tx = h("textarea", { class: "input", id: "ad-text", rows: "4", maxlength: "2000", required: true, placeholder: "When a critical alert arrives, summarize it with AI, ask an analyst, then open a high case." });
  const out = h("div", { class: "stack", role: "status", "aria-live": "polite" });
  let close;
  const form = h("form", { class: "stack", onsubmit: async (e) => {
    e.preventDefault();
    out.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "Drafting…"));
    try {
      const r = await api("POST", "/api/ai/draft-workflow", { text: tx.value.trim(), hook_id: hk.value });
      await refreshCounts();
      add((out.replaceChildren(), out), [
        h("div", { class: "okline" }, `Drafted “${r.workflow.name}” (${plural(r.workflow.steps.length, "step")}, ${r.source === "model" ? "by the AI model" : "by the offline drafter"}). Saved switched OFF.`),
        r.notes && r.notes.length ? h("ul", { style: "margin:0;padding-left:18px;font-size:13.5px" }, r.notes.map((n) => h("li", null, n))) : null,
        h("div", { class: "untrusted" }, h("div", { class: "ub" }, icon("shield"), "AI-drafted · review every step and destination before enabling"),
          h("div", { style: "padding:10px 12px" }, h("div", { class: "row", style: "gap:4px" }, r.workflow.steps.map((st) => h("span", { class: "b step t-" + st.type, title: st.id }, icon((STEP_META[st.type] || { ic: "dot" }).ic), (STEP_META[st.type] || { label: st.type }).label))))),
        h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn primary", type: "button", onclick: () => { close(); go("workflows", r.workflow.id); } }, "Review in the builder", icon("arrow")))]);
    } catch (x) { out.replaceChildren(h("ul", { class: "errlist" }, ((x.body && x.body.errors) || [x.message]).map((m) => h("li", null, m)))); }
  } },
    h("div", { class: "field" }, h("label", { for: "ad-hook" }, "Which events?"), hk, h("span", { class: "hint" }, "The draft uses the fields SANTO learned from this hook.")),
    h("div", { class: "field" }, h("label", { for: "ad-text" }, "What should happen?"), tx),
    h("button", { class: "btn primary", type: "submit", style: "align-self:flex-start" }, icon("ai"), "Draft it"));
  close = modal("Describe it, AI drafts it", h("div", { class: "stack" },
    h("p", { class: "muted", style: "margin:0" }, "The draft is a starting point, never live: it is saved switched off, an approval sits between any AI step and any action, and you review every destination before enabling."), form, out));
}

// Every place a workflow can reach or reveal: URLs and hosts (http), pack actions and their hosts, secrets. Recurses
// into foreach/parallel bodies. The basis of the review shown before an AI-drafted workflow is enabled.
// Walks the engine's real shapes: foreach nests one step in `do`, parallel nests steps in `branches`. An agent calls its
// pack tools itself, and run_workflow reaches wherever that workflow reaches. Missing any of these would let the review say
// "sends nothing outside" about a workflow that does.
function destinations(steps, out = { http: [], actions: [], starts: [], secrets: new Set() }) {
  for (const st of steps || []) {
    for (const n of secretRefs(st)) out.secrets.add(n);
    if (st.type === "http") {
      let host = "decided at run time"; try { const u = new URL(st.url); if (!/{{/.test(u.hostname)) host = u.hostname; } catch { /* templated */ }
      out.http.push({ step: st.id, method: st.method || "GET", url: st.url || "", host });
    }
    if (st.type === "action") { const a = packAction(st.action); out.actions.push({ step: st.id, action: st.action, hosts: a ? a.pack.egress_hosts || [] : [], approval: a ? a.action.requires_approval : false }); }
    if (st.type === "agent") for (const tool of st.tools || []) { if (!tool || !tool.action) continue; const a = packAction(tool.action); out.actions.push({ step: st.id, action: tool.action, hosts: a ? a.pack.egress_hosts || [] : [], approval: false, agent: tool.kind === "read" ? "read" : "act" }); }
    if (st.type === "run_workflow") out.starts.push({ step: st.id, t: "Starts the workflow " + st.workflow, d: "it can send wherever that workflow sends: review it too" });
    if (!Object.hasOwn(STEP_META, st.type)) out.starts.push({ step: st.id, t: `Runs a "${st.type}" step this console cannot describe`, d: "read the workflow before enabling it" });
    if (st.do) destinations([st.do], out);
    if (Array.isArray(st.branches)) destinations(st.branches, out);
  }
  return out;
}
async function reviewDestinations(w) {
  if (!packCat) { try { packCat = (await api("GET", "/api/packs")).packs || []; } catch { packCat = []; } }
  const d = destinations(w.workflow.steps);
  const ack = h("input", { type: "checkbox", id: "rv-ack" });
  return new Promise((resolve) => {
    let done = false, close;
    const finish = (v) => { if (done) return; done = true; resolve(v); close(); };
    const go2 = h("button", { class: "btn primary", type: "button", id: "rv-enable", disabled: true, onclick: () => finish(true) }, icon("check"), "Enable");
    ack.addEventListener("change", () => { go2.disabled = !ack.checked; });
    const row = (ic, t, sub) => h("div", { class: "act" }, h("span", { style: "color:var(--c-orange)" }, icon(ic)), h("div", null, h("b", { style: "display:block;overflow-wrap:anywhere" }, t), sub ? h("span", { class: "muted mono", style: "font-size:12px;overflow-wrap:anywhere" }, sub) : null));
    const items = [
      ...d.http.map((x) => row("http", `${x.method} ${x.url}`, `step ${x.step} · host ${x.host}`)),
      ...d.actions.map((x) => row("library", x.action, `step ${x.step} · may reach ${x.hosts.join(", ") || "its declared hosts"}${x.approval ? " · needs an approval first" : ""}${x.agent === "read" ? " · the AI agent may call it to look things up" : x.agent ? " · the AI agent may propose it; a person decides" : ""}`)),
      ...d.starts.map((x) => row("wf", x.t, `step ${x.step} · ${x.d}`)),
      ...[...d.secrets].map((n) => row("key", "Uses secret " + n, "the value is never shown or sent to the AI")),
    ];
    const body = h("div", { class: "stack" },
      h("div", { class: "untrusted" }, h("div", { class: "ub" }, icon("shield"), "AI chose these destinations"), h("p", { style: "margin:0;padding:10px 12px;font-size:13.5px" }, "This workflow was drafted by AI. Enabling it is your approval of every place it can send data. Check each one.")),
      items.length ? h("div", { class: "consequence", "data-testid": "review-list" }, h("div", { class: "lab" }, "Where it can send data"), items) : h("div", { class: "okline" }, "It sends nothing outside SANTO and uses no secrets."),
      h("label", { class: "row", style: "gap:8px;font-weight:650", for: "rv-ack" }, ack, "I checked every destination and secret above"),
      h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn", type: "button", onclick: () => finish(false) }, "Cancel"), go2));
    const m = h("div", { class: "modal", style: "width:min(640px,100%)" }, h("div", { class: "modal-h" }, h("h2", null, "Review before enabling “" + w.name + "”")), h("div", { class: "modal-b" }, body));
    close = openOverlay(m, { label: "Review before enabling", onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

// Enabling is refused (409 not_ready) while a pack is unconfigured or a secret is unset: show what is missing instead of an error.
async function enableWorkflow(w, v) {
  if (v && /^draft-/.test(w.id) && !(await reviewDestinations(w))) { const e = new Error("not reviewed"); e.quiet = true; throw e; }
  try { await api("PATCH", "/api/workflows/" + w.id, { enabled: v }); }
  catch (e) {
    if (e.status !== 409 || !e.body || e.body.error !== "not_ready") throw e;
    const close = modal("“" + w.name + "” is not ready yet", h("div", { class: "stack" },
      h("p", { class: "muted", style: "margin:0" }, "It stays switched off until everything below is green. Secrets go under Settings; packs are configured by an admin."),
      readinessList(e.body.readiness),
      h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn", type: "button", onclick: () => { close(); go("settings"); } }, icon("key"), "Open Settings"))));
    e.quiet = true;
    throw e;
  }
}
