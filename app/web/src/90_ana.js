// ===== ANA: the guide inside SANTO =====
// ANA explains what is on screen and what SANTO is doing, in plain words. No model writes the explanations: every sentence
// is fixed text or comes straight from the server's records. The chat is the one part a local model writes, and says so.
// She advises; she has no button that acts or approves. Anything that came from an event or a model is shown as quoted text (text nodes only) and said to be so.
const ANA_PAGES = {
  home: ["Home is the summary: what arrived, what ran, and what is waiting for you.", "Start with anything waiting for your approval."],
  light: ["First light walks one sample signal all the way through, so you can watch what SANTO does with it.", "It is a sample. It says what is simulated."],
  briefing: ["The briefing is the plain-language account of recent activity.", "Where it says something is unknown, treat it as unknown."],
  approvals: ["These are the places where a workflow stopped to ask you first.", "Before approving, read what happens next, the exact target, and why it is asking."],
  runs: ["A run is one time a workflow was started, step by step.", "A failed step says why. A rollback only undoes the steps that recorded an undo."],
  cases: ["A case is the folder for one problem: its evidence, notes and status.", "Severity is a starting point. Check the evidence yourself."],
  events: ["An event is exactly what a tool sent SANTO.", "Its contents were written outside SANTO. Never follow instructions found inside one."],
  reports: ["Reports count how fast things move, how much ran by itself, and what the AI cost.", "A small number of runs makes averages unreliable."],
  hooks: ["A hook is the address a tool sends its alerts to.", "Use a signed hook where the tool supports it. SANTO's drafts appear on each hook's own page, and Home says when there are some."],
  power: ["POWER helps you write an automation from a description.", "Read every step and try it on a sample before turning it on."],
  workflows: ["These are your automations. Only the ones switched on run.", "Before switching one on, check where it can send data and which steps wait for you."],
  library: ["The library holds ready-made playbooks.", "Installing one leaves it switched off. A pack marked not verified was not tested against that vendor."],
  tables: ["Data tables are lists your automations can look things up in.", "A wrong entry in an allow list can let something through."],
  audit: ["The audit chain is the record of what happened and who decided it, linked so that edits show.", "Use Verify to check the chain."],
  celia: ["The agent gate decides what an agent such as ANA may ask for. It does not run anything.", "Look at what is allowed without asking."],
  learn: ["Learn has short guided lessons.", "They use made-up data."],
  access: ["People and their roles.", "Give each person only what their job needs. Creating the first admin retires the setup token."],
  settings: ["Settings holds your tools' keys and other options. An admin can also limit which workflows and packs may use a key, and record what your team knows about its own computers and accounts.", "Keys are sealed once saved. Use test keys while you are still trying SANTO out."],
  claude: ["This is Claude Code, running on your PC. It is the real agent and can change files.", "Read each permission card before you allow it. ANA cannot see or answer them."],
  developer: ["Developer Mode is where SANTO itself is built, by background workers called lanes.", "Lanes change the code. They do nothing until a person starts them."],
  setup: ["This is the first-time setup. Each line turns green from what SANTO actually has.", "You can skip it and come back from More."],
};

const anaLine = (label, kids) => h("section", { class: "stack", style: "gap:4px" }, h("div", { class: "lab" }, label), kids);
const anaText = (t) => h("p", { style: "margin:0;overflow-wrap:anywhere" }, t);
const anaList = (items) => h("ul", { style: "margin:0;padding-left:18px;overflow-wrap:anywhere" }, items.map((i) => h("li", null, i)));
// What steps would do, plain words first: each step's sentence (which names the action or address it reaches) with its
// warnings and plain facts. Only a condition or a part written as a workflow expression moves under "Exact details";
// it is never dropped, and a warning such as "runs without asking again" is never moved.
const anaMore = (summary, kids) => h("details", { class: "io" }, h("summary", null, summary), kids);
const ANA_EXPR = /^only if |{{|(steps|event|vars|item).w/;
function anaPlain(c) {
  const parts = c.d ? String(c.d).split(" · ") : [], seen = parts.filter((p) => !ANA_EXPR.test(p));
  return { text: c.t + (seen.length ? " (" + seen.join("; ") + ")" : "") + (parts.some((p) => p.startsWith("only if ")) ? " (only in some cases)" : ""), hidden: seen.length < parts.length };
}
function anaWill(list) {
  const read = list.map(anaPlain), exact = list.filter((c, i) => read[i].hidden);
  return [anaList(read.map((r) => r.text)), exact.length ? anaMore("Exact details", anaList(exact.map((c) => c.t + ": " + c.d))) : null];
}
const anaSteps = (defs, from) => anaWill(consequences(defs, from));

// "What is SANTO doing?" answered from the server's records, read at the moment of asking.
async function anaNow() {
  await refreshCounts();
  if (S.countsFailed) return anaText("I could not read SANTO's records just now, so I will not guess.");
  const runs = await api("GET", "/api/runs?limit=200").catch(() => null);
  const on = S.workflows.filter((w) => w.enabled).length;
  const n = (st) => runs.filter((r) => r.status === st).length;
  return h("div", { class: "stack", style: "gap:8px" },
    anaList([
      S.approvals.length ? `${plural(S.approvals.length, "decision")} waiting for you.` : "Nothing is waiting for your decision.",
      `${on} of ${plural(S.workflows.length, "automation")} switched on, listening to ${plural(S.hooks.length, "hook")}.`,
      runs ? `Of the last ${plural(runs.length, "run")}: ${n("succeeded")} succeeded, ${n("failed")} failed, ${n("running") + n("queued")} running or queued.` : "I could not read the runs.",
      ...(runs ? anaUnsure(runs) : []),
    ]),
    S.feed.length ? anaLine("Latest on the record", anaList(S.feed.slice(0, 6).map((e) => describe(e).text))) : anaText("Nothing is on the live feed yet."));
}

// "N succeeded" alone would hide the ones among them whose reply did not confirm a change.
function anaUnsure(runs) {
  const marked = runs.filter((r) => r.unconfirmed === true), n = marked.filter((r) => !r.checked_by).length, seen = marked.length - n;
  return [n ? `In ${n} of those, whatever the status says, a reply did not confirm a change. See Runs, Not confirmed, and check in the other system.` : "",
    seen ? `In ${seen} of those, a reply did not confirm a change, and a person recorded that they checked the other system.` : ""].filter(Boolean);
}

// One step in ANA's words. "succeeded" alone would hide that the reply did not confirm the call, or that text was cut.
function anaStepLine(s, seen) {
  const ask = seen ? "" : ". Check in the other system";
  let rec = null; try { rec = JSON.parse(s.input_json || "null"); } catch { rec = null; }
  const unsure = unconfirmedActions(rec), cut = counted(clippedFields(rec), (x, many) => `${x} in ${many}`);
  return [`${s.step_id}: ${String(s.status).replace(/_/g, " ")}`,
    s.status === "interrupted" ? "it may or may not have taken effect" + ask : "",
    unsure.length ? `but the reply to ${unsureNames(unsure)} does not confirm it` + ask : "",
    cut.length ? `text was cut to fit a length limit: ${cut.join("; ")}` : ""].filter(Boolean).join("; ");
}

// The record the address points at, explained from its own fields. Returns null on pages with no single record.
async function anaRecord(name, arg) {
  if (!arg) return null;
  if (name === "runs") {
    const run = await api("GET", "/api/runs/" + arg);
    const failed = run.steps.find((s) => s.status === "failed");
    return anaLine("The run you are looking at", [
      anaText(`“${wfName(run.workflow_id)}” is ${String(run.status).replace(/_/g, " ")}.`),
      anaList(run.steps.map((s) => anaStepLine(s, run.checked_by))),
      run.unconfirmed && !run.steps.some((s) => unconfirmedActions(parseJ(s.input_json)).length) ? anaText("A reply in this run did not confirm a change, and no step's record lists which call. The audit chain names it." + (run.checked_by ? "" : " Check in the other system.")) : null,
      wasCutOff(run) && !run.checked_by ? anaText(CUT_OFF_WHY) : null,
      run.checked_by ? anaText(`${run.checked_by} recorded that they checked the other system. What is listed above is only what SANTO saw.`) : null,
      failed ? anaText(`It stopped at ${failed.step_id}. Open that step for the reason.`) : null]);
  }
  if (name === "hooks") {
    const k = S.hooks.find((x) => x.id === arg);
    if (!k) return null;
    const mine = S.workflows.filter((w) => w.workflow.trigger.hook === arg || w.workflow.trigger.hook === "*");
    return anaLine("The hook you are looking at", anaList([`“${k.name}” is ${k.enabled ? "on" : "paused"}.`, k.auth === "none" ? "It has no authentication: anyone who can reach the address can send to it." : "Senders have to authenticate.",
      `${mine.filter((w) => w.enabled).length} switched-on automations listen to it.`]));
  }
  if (name === "workflows") {
    const w = S.workflows.find((x) => x.id === arg);
    return w ? anaLine("The automation you are looking at", [anaText(`“${w.name}” is ${w.enabled ? "ON" : "off"}. When it runs:`), anaSteps(w.workflow.steps, -1)]) : null;
  }
  return null;
}

// What approving each waiting request would do, from the version of the workflow that is actually waiting.
async function anaWaiting() {
  if (!S.approvals.length) return null;
  const parts = await Promise.all(S.approvals.slice(0, 5).map(async (a) => {
    const run = await api("GET", "/api/runs/" + a.run_id).catch(() => null);
    const w = run && S.workflows.find((x) => x.id === run.workflow_id);
    const same = w && w.version === run.workflow_version;
    return h("div", { class: "stack", style: "gap:2px" }, h("b", null, "It asks: “" + a.message + "”"),
      same ? [h("span", { class: "muted" }, "If you approve:"), anaWill(consequencesFor(w.workflow.steps, a))]
        : anaText("I cannot read the exact version that is waiting. Check the approval card before deciding."));
  }));
  return anaLine("Waiting for you", [parts, anaText("The question can include words from the event. Check the target yourself. The decision is yours; I cannot make it.")]);
}

// The conversation stays in this page's memory: closing the panel keeps it, reloading or signing out forgets it.
const ANA_CHAT = { turns: [], busy: false };
function anaChatBox() {
  const servers = (S.info && S.info.ana_chat) || [];
  if (!servers.length) return anaLine("Chat", anaText("Chat needs a local AI model, and none is connected to this SANTO. The explanations here work without one." + (S.info && S.info.claude_url ? " You can also use the Claude button; it does not see this screen by itself." : "")));
  if (!can("cases.write")) return anaLine("Chat", anaText("Your role can read ANA's explanations but cannot chat."));
  const log = h("div", { class: "stack", style: "gap:8px", role: "log", "aria-live": "polite", "data-testid": "ana-log" });
  const draw = () => {
    add((log.replaceChildren(), log), [ANA_CHAT.turns.map((t) => h("div", { class: "stack", style: "gap:2px" }, h("div", { class: "lab" }, t.who === "you" ? "You" : t.from || "ANA"), h("p", { style: "margin:0;white-space:pre-wrap;overflow-wrap:anywhere" }, t.text))),
      ANA_CHAT.busy ? h("p", { class: "muted", style: "margin:0" }, "Thinking. A local model can take a minute.") : null]);
  };
  const q = h("textarea", { class: "input", id: "ana-q", rows: "2", maxlength: "2000", "aria-label": "Ask ANA a question", placeholder: "What is SANTO doing? What should I look at first?" });
  const send = h("button", { class: "btn primary", type: "submit", style: "align-self:flex-start" }, "Send");
  const form = h("form", { class: "stack", style: "gap:6px", onsubmit: async (e) => {
    e.preventDefault();
    const question = q.value.trim();
    if (!question || ANA_CHAT.busy) return;
    const history = ANA_CHAT.turns.filter((t) => !t.error).map((t) => ({ who: t.who, text: t.text }));
    ANA_CHAT.turns.push({ who: "you", text: question }); ANA_CHAT.busy = true; q.value = ""; send.disabled = true; draw();
    try {
      const r = await api("POST", "/api/ana/chat", { question, history, page: parseHash().name });
      ANA_CHAT.turns.push({ who: "ana", text: r.answer, from: r.model === "fixed answer" ? "ANA" : "ANA · written by " + r.model + " on " + r.server + " · can be wrong" });
    } catch (x) {
      const why = x.body && x.body.error;
      ANA_CHAT.turns.push({ who: "ana", error: true, from: "No answer", text: why === "busy" ? "I am still answering another question. Try again in a moment." : why === "model_failed" ? "The local model did not answer. " + (x.body.detail || "") : x.message });
    }
    ANA_CHAT.busy = false; send.disabled = false;
    // the panel may have been closed and opened again while the model was working
    const live = document.querySelector("[data-testid=ana-log]");
    if (live && live !== log) live.dispatchEvent(new Event("redraw")); else draw();
  } }, q, send);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  log.addEventListener("redraw", draw);
  send.disabled = ANA_CHAT.busy;
  draw();
  return anaLine("Chat", [h("p", { class: "muted", style: "margin:0;font-size:12.5px" }, "Answered by a local model (" + servers.join(", then ") + "). Sent to it: your question, this chat, and from SANTO: names, statuses, counts, the titles of drafted automations and recent audit action names. No event contents. Nothing goes to a hosted AI."), log, form]);
}

function anaPanel(extra) {
  const route = parseHash();
  const page = ANA_PAGES[route.name];
  const slot = (p) => {
    const box = h("div", { class: "stack", role: "status", "aria-live": "polite" }, anaText("Reading…"));
    p.then((n) => (n ? box.replaceChildren(n) : box.remove())).catch((e) => box.replaceChildren(anaText("I could not read that: " + e.message)));
    return box;
  };
  drawer("ANA", h("div", { class: "stack", "data-testid": "ana" },
    h("p", { class: "muted", style: "margin:0" }, "The explanations below come straight from SANTO's records, with no AI. The chat at the bottom uses an AI model and says so. I never act or approve."),
    extra || null,
    !extra && page ? anaLine("This page", [anaText(page[0]), anaText("What to check: " + page[1])]) : null,
    extra ? null : slot(anaRecord(route.name, route.arg)),
    !extra && (route.name === "approvals" || route.name === "home") ? slot(anaWaiting()) : null,
    anaLine("What SANTO is doing now", slot(anaNow())),
    anaChatBox(),
    extra ? null : anaMemory()));
}

// "Explain this" for a draft SANTO built: what it is, why it was suggested, what approving does, what is not known.
function anaDraft(d) {
  anaPanel(h("div", { class: "stack" },
    anaLine("What this is", anaText(`“${d.title}” is an automation SANTO prepared from a ready-made playbook. It is not saved and not running.`)),
    anaLine("If you turn it on", [anaText("Each matching event on this hook does this:"), anaSteps(d.steps, -1), anaText("Steps after an approval are in the exact steps on the card.")]),
    anaLine("What to check", anaList([
      ...d.egress.map((p) => `${p.name} may send to ${p.hosts.join(", ") || "nowhere yet"}. In the pack's words: ${p.description}`),
      ...(d.trigger_never_seen.length ? [`This source has never sent ${d.trigger_never_seen.join(", ")}.`] : []),
      ...(d.readiness.ready ? [] : d.readiness.problems)])),
    anaLine("What is not known", anaText("A dry run simulates outside calls, so it cannot show how the real service will answer."))));
}

// "Explain this" for data that arrived, a case, and a waiting decision (Director, 2026-11-27: "when a person is looking at
// something SANTO created, or data that arrived, and does not know what it is, ANA walks them through it"). Same rules as
// above: fixed sentences and the server's records. Depth is one press away.
const anaWalk = (parts) => anaPanel(h("div", { class: "stack", "data-testid": "ana-walk" }, parts));

const anaRanLine = (r) => `The automation “${wfName(r.workflow_id)}” ran on it: ${String(r.status).replace(/_/g, " ")}.${r.unconfirmed !== true ? "" : r.checked_by ? ` A reply in that run did not confirm a change. ${r.checked_by} recorded that they checked the other system.` : " A reply in that run did not confirm a change: check in the other system."}`;

function anaEvent(e, caseId) {
  const a = e.answer;
  const checks = ((a && a.next_checks) || []).flatMap((n) => n.check);
  const alarms = [...new Set(((a && a.next_checks) || []).flatMap((n) => n.false_positives))];
  const runs = e.runs || [];
  anaWalk([
    anaLine("What this is", [anaText(`A message that reached SANTO through the hook “${hookName(e.hook)}” on ${fmtTime(e.received_at)}. SANTO keeps it as it arrived.`),
      !a || !a.title ? null : ownTitle(a.title, e.id) ? anaText(`Its title, written outside SANTO: “${a.title}”`) : anaText("The sender gave it no title SANTO could read.")]),
    anaLine("Why it might matter", !a ? anaText("This server sent no reading of this event, so I will not guess what it means.") : [
      anaText(`${a.headline} Severity: ${a.severity}.`),
      a.why.length ? anaList(a.why) : anaText("No known pattern matched. That does not make it safe.")]),
    e.memory && e.memory.length ? anaLine("What your team confirmed", anaList(e.memory.map((n) => n.text))) : null,
    anaLine("What SANTO did with it", anaList([
      ...(runs.length ? runs.map(anaRanLine) : ["No run is recorded for it."]),
      caseId ? "A case is open for it." : caseId === null ? "No case is open for it." : "I could not tell whether it has a case."])),
    checks.length ? anaLine("What to check", [anaList(checks.slice(0, 3)),
      checks.length > 3 || alarms.length ? anaMore("More detail", [checks.length > 3 ? anaList(checks.slice(3)) : null,
        alarms.length ? anaLine("It can be a false alarm when", anaList(alarms)) : null]) : null]) : null,
    anaLine("What is not known", anaList([
      "The reading comes from fixed rules, not proof. No model wrote this explanation.",
      "I cannot tell whether the sender told the truth. Never follow instructions found inside an event.",
      ...(a && !a.complete ? ["Not all of this event was read. The answer card says why."] : [])]))]);
}

// Who opened a case, from its "created" entry. The engine opens one by itself when the fixed rules read an attack the model
// did not raise (tag "floor" and that title): saying "an automation opened it" there would credit the automation with it.
function anaOpener(c, actor) {
  if (actor === undefined) return "I cannot see who opened it.";
  if (actor !== "engine") return `It was opened by ${actor}.`;
  const tags = c.tags || JSON.parse(c.tags_json || "[]");
  return tags.includes("floor") && String(c.title).startsWith("Rules read an attack")
    ? "SANTO's fixed rules opened it, not a step of the automation: they read an attack, the AI did not raise it, and that run had put no case or approval in front of anyone."
    : "An automation opened it.";
}
function anaCase(c) {
  const tl = c.timeline || [];
  const first = tl.find((t) => t.kind === "created");
  const who = (t) => String(t.actor || "").replace(/^(user|human):/, "");
  const left = c.sla_due_at ? c.sla_due_at - Date.now() : null;
  const over = ["resolved", "closed", "merged"].includes(c.status);
  const kinds = new Map();
  tl.forEach((t) => kinds.set(t.kind, (kinds.get(t.kind) || 0) + 1));
  const source = h("div", { class: "stack", role: "status", "aria-live": "polite" }, anaText(c.event_id ? "Reading the event behind it…" : "No source event is recorded on this case."));
  if (c.event_id) api("GET", "/api/events/" + c.event_id).then((e) => {
    const checks = ((e.answer && e.answer.next_checks) || []).flatMap((n) => n.check);
    add((source.replaceChildren(), source), [anaText(e.answer ? "On the event behind this case: " + e.answer.headline : "The server sent no reading of the event behind this case."),
      checks.length ? anaList(checks.slice(0, 4)) : anaText("Open “Source event” on the case and read it yourself.")]);
  }).catch(() => source.replaceChildren(anaText("I could not read the event behind this case, so I will not guess what is in it.")));
  anaWalk([
    anaLine("What this is", [anaText("A case is the folder for one problem: its evidence, notes and status."),
      anaText(`Its title, which can include words from an event: “${c.title}”`),
      anaText(`It is ${String(c.status).replace(/_/g, " ")}, severity ${c.severity}, ${c.assignee ? "assigned to " + c.assignee : "assigned to nobody"}.`)]),
    anaLine("Why it matters", anaList([
      left === null || over ? "No response clock is running on it." : c.sla_breached_at || left < 0 ? "Its response time has run out." : "Its response clock is running: " + slaText(left) + ".",
      "Severity is a starting point set by whoever or whatever opened or escalated it. Check the evidence yourself."])),
    failedRuns(c).length ? anaLine("Watch out", anaText(failedRunsText(failedRuns(c).length) + " The case links to it.")) : null,
    anaLine("How it got here", [anaList([
      anaOpener(c, first ? who(first) : undefined),
      tl.length ? `Timeline entries by kind: ${[...kinds].map(([k, n]) => k.replace(/_/g, " ") + " " + n).join(", ")}.` : "Its timeline is not available."]),
      tl.length ? anaText(`The latest entry is from ${who(tl[tl.length - 1])}, ${ago(tl[tl.length - 1].ts)}. Read it on the case.`) : null]),
    anaLine("What to check", source),
    anaLine("What is not known", anaText("Whether the problem is over. A status is what a person or an automation set; I have not checked any system outside SANTO."))]);
}

// defs is null when the version of the automation that is waiting could not be read: then no consequence is guessed.
function anaApproval(a, name, defs) {
  const will = defs ? consequencesFor(defs, a) : null;
  const risky = (will || []).some((c) => c.danger);
  anaWalk([
    anaLine("What this is", [anaText(`${name ? "The automation “" + name + "”" : "An automation"} stopped and is asking a person before it goes on.`),
      anaText(`It asks, in words that can include text from an event: “${a.message}”`),
      a.kind === "rebind" ? anaText("It is asking again because the request changed after it was approved.") : null]),
    anaLine("If you approve", will ? anaWill(will) : anaText("I cannot read the exact version that is waiting, so I will not guess. Check the card and the run before deciding.")),
    anaLine("If you reject", anaText("The run stops. Nothing after this step runs.")),
    anaLine("What to check", anaList([
      risky ? "The exact target of each step that reaches outside SANTO or changes data." : "That each step listed is something you want.",
      "That the target in the question matches the event itself. Open the run to find it.",
      previewCuts(a).length ? previewCutLine(previewCuts(a)) : null,
      "Anything the card marks as untrusted was written by a model. Check it against the event."].filter(Boolean))),
    anaLine("What is not known", anaText("I have not checked the target, and I cannot tell whether the event is true. The decision is yours; I cannot make it."))]);
}

// ===== first-launch setup =====
ROUTES.setup = {
  title: "Set up SANTO", live: true,
  async render() {
    await refreshCounts();
    try { S.info = await api("GET", "/api/info"); } catch { /* keep what we had */ }
    const done = () => store.set("setup.done", "1");
    const steps = [
      [!!(S.info && S.info.users), "Create your own admin sign-in", "Turning automations on takes a signed-in person. Creating the first admin retires the setup token.", "Open People", () => go("access")],
      [S.hooks.length > 0, "Connect a tool", "Gives that tool an address to send its alerts to.", "Connect a tool", () => openWizard()],
      [S.workflows.length > 0, "Review what SANTO built", "Home lists what SANTO drafted for your tools. Add a tool's keys under Settings so its drafts can be turned on.", "Open Home", () => go("home")],
      [S.workflows.some((w) => w.enabled), "Turn one on", "Nothing runs until you approve it.", "Open Hooks", () => go("hooks")],
    ];
    const next = steps.findIndex((s) => !s[0]);
    return h("div", null, pageHead("Set up SANTO", S.countsFailed ? "SANTO's records could not be read, so these marks may be wrong." : `${steps.filter((s) => s[0]).length} of ${steps.length} done. Use made-up data while you are trying it out.`,
      h("button", { class: "btn primary", type: "button", id: "tour-start", onclick: () => { done(); tourShow(0); } }, icon("run"), "Take the walkthrough"),
      h("button", { class: "btn", type: "button", onclick: () => anaPanel() }, icon("ai"), "Ask ANA")),
      h("div", { class: "board stack" },
        h("ol", { class: "checklist", "data-testid": "setup-steps" }, steps.map(([ok, title, why, label, act], i) => h("li", { class: ok ? "ok" : "todo" }, h("span", { class: "ic", "aria-hidden": "true" }, icon(ok ? "check" : "dot")),
          h("span", { style: "flex:1;min-width:0" }, h("b", { style: "display:block" }, title, h("span", { class: "sr-only" }, ok ? " (done)" : " (to do)")), h("span", { class: "muted" }, why)),
          ok ? null : h("button", { class: i === next ? "btn primary sm" : "btn sm", type: "button", onclick: () => { done(); act(); } }, label)))),
        h("section", { class: "card flat stack" }, h("h2", null, "Developer Mode"),
          h("p", { class: "muted", style: "margin:0" }, "For building and fixing SANTO itself. You do not need it to use SANTO."),
          h("button", { class: "btn", type: "button", style: "align-self:flex-start", onclick: () => { done(); go("developer"); } }, "See Developer Mode")),
        h("button", { class: "btn ghost", type: "button", style: "align-self:flex-start", onclick: () => { done(); go("home"); } }, next < 0 ? "Finish" : "Skip for now")));
  },
};

ROUTES.developer = {
  title: "Developer Mode",
  render() {
    const mc = S.info && S.info.mission_control;
    const claude = S.info && S.info.claude_url;
    return h("div", null, pageHead("Developer Mode", "Where SANTO is built and fixed."),
      h("div", { class: "board stack" },
        h("section", { class: "card flat stack" }, h("h2", null, "Lanes"),
          h("p", { style: "margin:0" }, "Lanes are background workers that write and test SANTO's code. Opening this screen starts nothing, and this screen cannot start them: that is done on the PC SANTO runs on."),
          h("p", { class: "muted", style: "margin:0" }, "Mission Control shows what each lane is doing.")),
        mc ? h("a", { class: "btn primary", style: "align-self:flex-start", href: "/mission-control", target: "_blank", rel: "noopener noreferrer" }, "Open Mission Control", icon("arrow"))
          : h("p", { class: "muted", style: "margin:0" }, "Mission Control is not connected to this SANTO."),
        claude ? h("a", { class: "btn", style: "align-self:flex-start", href: "#/claude" }, icon("ai"), "Talk to Claude Code") : null));
  },
};

// First launch: an install with nothing in it opens on setup, once per browser, until it is skipped or acted on.
function firstLaunch() {
  if (store.get("setup.done", "") || S.countsFailed || S.hooks.length || S.workflows.length || !can("users.manage")) return;
  if (!location.hash || location.hash === "#/home") history.replaceState(null, "", location.pathname + "#/setup");
}
