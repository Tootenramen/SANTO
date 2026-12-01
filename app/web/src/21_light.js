// ===== First light (APP-2): a sample alert goes in; a verdict, a case and a written briefing come out, with nothing built =====
// Honest by construction: every sample is SIMULATED and marked so in the event, the case title and on screen. The reading
// flow the console saves has two steps (a suggest-only agent with one local read tool, then a case): nothing in it can
// call out or change anything outside this install. It is switched off again as soon as the sample is in, and it only
// listens to its own sample hook, whose secret is never shown to anyone. The case keeps the severity the sample's source
// tool gave it: a model's reading never raises, lowers or closes anything here.

const LIGHT_ID = "first-light";
const LIGHT_HOOK = "First light samples (SIMULATED)";
const LIGHT_SAMPLES = [
  { key: "edr", tool: "Endpoint (EDR)", event: { simulated: true, source: "sample-edr", title: "winword.exe started encoded PowerShell", severity: "high", host: "FIN-LT-042", user: "j.doe@example.com",
    process: { parent: "winword.exe", name: "powershell.exe", command_line: "powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQA" }, source_ip: "203.0.113.24" } },
  { key: "idp", tool: "Identity", event: { simulated: true, source: "sample-idp", title: "Impossible travel on a privileged account", severity: "high", event_type: "impossible_travel", user: "admin@example.com", privileged: true,
    source_ip: "198.51.100.7", previous_ip: "203.0.113.9", minutes_between: 11, mfa_result: "success" } },
  { key: "mail", tool: "Mail", event: { simulated: true, source: "sample-mail", title: "Invoice lure reported by three users", severity: "medium", event_type: "phishing_reported", subject: "Overdue invoice: action required today",
    sender: "billing@invoice-payments.example.net", reports: 3, urls: ["http://invoice-payments.example.net/login"], attachment: "invoice.pdf.exe" } },
  { key: "fw", tool: "Firewall", event: { simulated: true, source: "sample-firewall", title: "Internal port scan, 412 attempts", severity: "low", event_type: "port_scan", source_ip: "10.20.4.18", target_subnet: "10.20.9.0/24", attempts: 412, blocked: true } },
];
const lightWorkflow = (hook) => ({
  id: LIGHT_ID, name: "First light: reads sample alerts only",
  trigger: { hook, when: "event.body.simulated == true" },
  steps: [
    { id: "read", type: "agent", autonomy: "suggest", goal: "Decide whether this alert is malicious, suspicious or benign. Say why, citing the evidence.", tools: [{ builtin: "santo.related_events" }] },
    { id: "open", type: "case", title: "[SIMULATED] {{ event.body.title }}", severity: "{{ event.body.severity }}", tags: ["simulated", "first-light"] },
  ],
});
// key order is not meaning: compare definitions independently of it
const canon = (v) => Array.isArray(v) ? "[" + v.map(canon).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}" : JSON.stringify(v);

// Sends one sample through. Returns the run id. Throws with a plain reason when it will not (or cannot) do so safely.
async function sendFirstLight(sample) {
  // fresh lists: a stale or failed one must not decide what is safe to switch on
  const [workflows, hooks] = await Promise.all([api("GET", "/api/workflows"), api("GET", "/api/hooks")]);
  const mine = workflows.find((w) => w.workflow.id === LIGHT_ID);
  let hook = null;
  if (mine) {
    const bound = mine.workflow.trigger && mine.workflow.trigger.hook;
    if (canon(mine.workflow) !== canon(lightWorkflow(bound))) throw new Error(`A workflow called "${LIGHT_ID}" exists and is not the sample reader (someone changed it). It was not switched on. Rename or remove it, then try again.`);
    hook = hooks.find((x) => x.id === bound) || null;
    // the same two steps pointed at a real tool's hook would post the sample there and run that tool's playbooks on it
    if (hook && hook.name !== LIGHT_HOOK) throw new Error(`The "${LIGHT_ID}" workflow now listens to "${hook.name}", which is not the sample hook. Nothing was sent. Rename or remove that workflow, then try again.`);
  }
  // any other workflow on every hook, or on the sample hook itself, would receive the sample like a real alert: the person decides that, not us
  const others = workflows.filter((w) => w.enabled && w.workflow.id !== LIGHT_ID && w.workflow.trigger && (w.workflow.trigger.hook === "*" || (!!hook && w.workflow.trigger.hook === hook.id)));
  if (others.length && !(await confirmDialog("Other workflows will see this sample", `These other switched-on workflows would also run on it and treat the sample like a real alert: ${others.map((w) => w.workflow.name || w.workflow.id).join(", ")}. Send it anyway?`, "Send the sample", true))) return null;
  if (!hook) hook = await api("POST", "/api/hooks", { name: LIGHT_HOOK }); // the secret in the reply is dropped here
  const saved = await api("POST", "/api/workflows", lightWorkflow(hook.id));
  if (saved.readiness && !saved.readiness.ready) throw new Error("The sample reader is not ready: " + saved.readiness.problems.join("; "));
  let sent, offError = null;
  try {
    await api("PATCH", "/api/workflows/" + LIGHT_ID, { enabled: true });
    sent = await api("POST", `/api/hooks/${hook.id}/test`, { body: sample.event });
  } finally {
    try { await api("PATCH", "/api/workflows/" + LIGHT_ID, { enabled: false }); } catch (e) { offError = e; }
  }
  if (offError) toast("The sample reader is still switched on", `It only reads its own sample hook. Switch it off under Workflows. (${offError.message})`, "warn", "alert");
  await refreshCounts();
  if (!sent.runs || !sent.runs.length) throw new Error("The sample arrived but nothing read it. Look under Events, then try again.");
  // another workflow may have started runs for it too: pick the reader's
  for (const id of sent.runs) {
    if (sent.runs.length === 1) return id;
    if ((await api("GET", "/api/runs/" + id)).workflow_id === LIGHT_ID) return id;
  }
  return sent.runs[0];
}

// The other way in: a whole night of alerts at once (FIRST_RUN: an attack and a routine one from each of four tools), with
// no workflow at all. They only arrive; the Briefing then reads them with the offline rules and says which need a person.
// Nothing is switched on, so anything already switched on that would see them is named first and the person decides.
async function sendNight(said) {
  const [workflows, hooks] = await Promise.all([api("GET", "/api/workflows"), api("GET", "/api/hooks")]);
  let hook = hooks.find((x) => x.name === LIGHT_HOOK) || null;
  const seeing = workflows.filter((w) => w.enabled && w.workflow.trigger && (w.workflow.trigger.hook === "*" || (!!hook && w.workflow.trigger.hook === hook.id)));
  if (seeing.length && !(await confirmDialog("Switched-on workflows will see these samples", `These would run on the samples and treat them like real alerts: ${seeing.map((w) => w.workflow.name || w.workflow.id).join(", ")}. Send all ${FIRST_RUN.length} anyway?`, "Send the samples", true))) return false;
  if (!hook) hook = await api("POST", "/api/hooks", { name: LIGHT_HOOK }); // the secret in the reply is dropped here
  let done = 0;
  try {
    for (const s of FIRST_RUN) { await api("POST", `/api/hooks/${hook.id}/test`, { body: s.event }); said(++done); }
  } catch (e) { throw new Error(`${done} of ${FIRST_RUN.length} samples arrived, then sending stopped: ${e.message}`); }
  await refreshCounts();
  return true;
}
function nightCard() {
  const allowed = can("hooks.write");
  const status = h("p", { role: "status", class: "muted", style: "margin:0;min-height:1.4em", "data-testid": "night-status" });
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad);overflow-wrap:anywhere" });
  const b = h("button", { class: "btn primary", type: "button", "data-testid": "night-send", style: "white-space:normal;text-align:center;max-width:100%", disabled: !allowed, onclick: async () => {
    b.disabled = true; err.textContent = "";
    try {
      if (await sendNight((n) => { status.textContent = `${n} of ${FIRST_RUN.length} arrived…`; })) { store.set("briefing.hours", "24"); go("briefing"); return; }
      status.textContent = "Nothing was sent.";
    } catch (e) { status.textContent = ""; err.textContent = e.message; }
    b.disabled = false;
  } }, icon("bolt"), `Send all ${FIRST_RUN.length}, then read the briefing`);
  return h("section", { class: "card flat stack", "aria-labelledby": "night-h" },
    h("div", { class: "card-head" }, h("h2", { id: "night-h", class: "grow" }, "Or send a whole night of alerts"), h("span", { class: "b warn" }, "SIMULATED")),
    h("p", { class: "muted", style: "margin:0" }, "An attack and a routine alert from each of four tools. No workflow is built or switched on and no case is opened: the Briefing reads them with the offline rules, on this server, and says which need a person first."),
    h("details", { class: "io" }, h("summary", null, "See what each one is"), h("ul", { style: "margin:8px 0 0;padding-left:18px;font-size:13.5px" }, FIRST_RUN.map((s) => h("li", null, h("b", null, s.event.title), ` · ${s.tool}. ${s.story}`)))),
    allowed ? h("div", null, b) : h("p", { class: "warnline", style: "margin:0" }, icon("alert"), "Your role cannot send samples: it needs hooks.write."),
    status, err);
}

const localAnalyst = () => !!S.info && S.info.ai_provider === "offline-heuristic";
const analystNote = () => localAnalyst()
  ? "Who reads it: the built-in offline rules, on this server. Nothing is sent to any model."
  : S.info && S.info.ai_provider
    ? `Who reads it: ${S.info.ai_provider === "router" ? "a model this install is configured to use (local or hosted), with the offline rules as the fallback" : `this install's AI provider, "${S.info.ai_provider}"`}. The sample text goes to it with recognised patterns (addresses, emails, credentials) replaced, but not user or host names; if that is a hosted model, the call may cost money.`
    : "Who reads it: this install's AI route, which could not be checked just now. If it is a hosted model, the sample text goes to it (addresses, emails and credentials replaced, user and host names not) and may cost money.";

function lightPicker() {
  const allowed = can("hooks.write") && can("workflows.write");
  const status = h("p", { role: "status", class: "muted", style: "margin:0;min-height:1.4em", "data-testid": "light-status" });
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad);overflow-wrap:anywhere", "data-testid": "light-error" });
  const buttons = [];
  const send = async (sample) => {
    buttons.forEach((b) => (b.disabled = true)); err.textContent = ""; status.textContent = "Reading the sample…";
    try {
      const run = await sendFirstLight(sample);
      if (run) { go("light", run); return; }
      status.textContent = "Nothing was sent.";
    } catch (e) { status.textContent = ""; err.textContent = e.message; }
    buttons.forEach((b) => (b.disabled = false));
  };
  return h("section", { class: "card flat stack", "aria-labelledby": "light-pick-h" },
    h("div", { class: "card-head" }, h("h2", { id: "light-pick-h", class: "grow" }, "Pick a sample alert"), h("span", { class: "b warn" }, "SIMULATED")),
    h("p", { class: "muted", style: "margin:0" }, "These four alerts are made up (example addresses, no real people). What happens to one is real: it is stored, read, written up and filed on this install."),
    h("ul", { class: "light-samples" }, LIGHT_SAMPLES.map((s) => {
      const b = h("button", { class: "btn", type: "button", disabled: !allowed, "data-sample": s.key, "aria-label": `Send the ${s.tool} sample: ${s.event.title}`, onclick: () => send(s) }, icon("bolt"), "Send");
      buttons.push(b);
      return h("li", null, h("span", { style: "min-width:0" }, h("b", { style: "display:block" }, s.event.title), h("span", { class: "muted", style: "font-size:13px" }, `${s.tool} · the sample tool calls it ${s.event.severity}`),
        h("details", { class: "io" }, h("summary", null, "See exactly what is sent"), h("pre", { class: "code" }, pretty(s.event)))), b);
    })),
    h("p", { style: "margin:0;font-size:13.5px", "data-testid": "light-analyst" }, analystNote()),
    allowed ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, "To do this the console adds a sample-only hook and a two-step reader (read the alert, open a case). It has no step that can call out or change anything outside this install, and it is switched off again once the sample is in.")
      : h("p", { class: "warnline", style: "margin:0" }, icon("alert"), "Your role cannot send samples: it needs hooks.write and workflows.write. Ask an admin to run this once."),
    status, err);
}

const lightMissing = (what) => h("p", { class: "warnline", style: "margin:0" }, icon("x"), `${what} could not be loaded. It exists on the run page; reload to try again.`);

async function lightResult(runId) {
  const run = await api("GET", "/api/runs/" + runId);
  if (run.workflow_id !== LIGHT_ID) return null;
  const working = run.status === "queued" || run.status === "running";
  S.lightWorking = working;
  if (working) return h("section", { class: "card flat stack", role: "status", "data-testid": "light-working" }, h("h2", null, "Reading the sample…"),
    h("p", { class: "muted", style: "margin:0" }, "A local model can take a minute. This page updates by itself."), h("a", { class: "btn sm", href: "#/runs/" + run.id }, "Watch the steps"));
  const readStep = run.steps.find((s) => s.step_id === "read"), caseStep = run.steps.find((s) => s.step_id === "open");
  const caseId = caseStep && caseStep.status === "succeeded" ? (parseJ(caseStep.output_json) || {}).case_id : null;
  // each part loads on its own: one that fails says so, it is never shown as "there is none"
  const [rep, brief, cost, event] = await Promise.all([
    readStep && readStep.status === "succeeded" ? api("GET", `/api/runs/${run.id}/steps/read/report`).catch(() => null) : null,
    caseId ? api("GET", `/api/cases/${caseId}/brief`).catch(() => null) : null,
    api("GET", `/api/runs/${run.id}/costs`).catch(() => null),
    api("GET", "/api/events/" + run.event_id).catch(() => null),
  ]);
  const body = (event && event.body) || {};
  const calls = (cost && cost.calls) || [];
  // Only a routed install records model calls. With the built-in analyst alone there are none to list, and it runs here.
  const builtIn = !!cost && !calls.length && localAnalyst() && !!rep && rep.usage.model_calls > 0;
  const readers = builtIn ? ["the built-in offline rules (offline-heuristic) on this server"] : [...new Set(calls.filter((c) => c.ok).map((c) => `${c.provider} (${c.model})`))];
  const onlyLocal = builtIn || (calls.length > 0 && calls.every((c) => c.provider === "offline-heuristic"));
  const part = (n, title, ...kids) => h("section", { class: "card flat stack", "data-light": n, "aria-labelledby": `light-${n}-h` }, h("h2", { id: `light-${n}-h` }, title), ...kids);
  return h("div", { class: "stack", "data-testid": "light-result" },
    h("div", { class: "warnline" }, icon("alert"), h("span", null, h("b", null, "SIMULATED alert. "), body.title ? String(body.title) : "The sample could not be reloaded.")),
    part("verdict", "Verdict",
      rep ? h("div", { class: "untrusted" }, h("div", { class: "ub" }, icon("ai"), "AI reading · untrusted · check it against the evidence"),
        h("div", { class: "stack", style: "padding:12px 14px;gap:8px" },
          h("p", { style: "margin:0;font-size:18px;font-weight:750;overflow-wrap:anywhere", "data-testid": "light-headline" }, rep.headline),
          h("p", { class: "muted", style: "margin:0;font-size:13px" }, rep.decision_reason),
          rep.findings.length ? h("ul", { class: "findings" }, rep.findings.map((f) => h("li", null, h("span", null, f.claim), h("span", { class: "cites" }, f.citations.map((c) => h("span", { class: "b mono", title: "Based on " + c }, c))))))
            : h("p", { class: "muted", style: "margin:0" }, "No claim in this reading is backed by evidence, so do not rely on it.")))
        : readStep && readStep.status === "succeeded" ? lightMissing("The verdict")
          : h("p", { class: "warnline", style: "margin:0" }, icon("alert"), "There is no verdict: the reading step did not finish. " + ((readStep && readStep.error) || run.error || "")),
      rep ? secondReading(rep) : null,
      rep ? nextChecksBlock(rep) : null),
    part("case", "Case",
      caseId ? h("p", { style: "margin:0" }, `Opened for you, at the severity the sample tool gave it (${body.severity || "not reloaded"}). The AI reading does not raise, lower or close it.`)
        : h("p", { class: "warnline", style: "margin:0" }, icon("alert"), "No case was opened. " + ((caseStep && caseStep.error) || run.error || "")),
      h("div", { class: "row" }, caseId ? h("a", { class: "btn primary", href: "#/cases/" + caseId }, icon("case"), "Open the case") : null, h("a", { class: "btn", href: "#/runs/" + run.id }, icon("run"), "See every step and its proof"))),
    caseId ? part("brief", "Briefing",
      brief ? h("div", { class: "stack" }, h("pre", { class: "code", "data-testid": "light-brief", style: "white-space:pre-wrap;overflow-wrap:anywhere;max-height:60vh" }, briefOnScreen(brief.markdown)),
        h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => copyText(brief.markdown, "Brief copied as Markdown") }, icon("copy"), "Copy as Markdown")))
        : lightMissing("The briefing")) : null,
    part("did", "What happened, and what did not",
      h("ul", { style: "margin:0;padding-left:18px", "data-testid": "light-did" },
        h("li", null, !cost ? "Who read it could not be loaded." : readers.length ? "Read by " + readers.join(", ") + "." : "Which reader answered is not recorded for this run; the run page shows its steps."),
        h("li", null, !cost ? "Whether any text left this server could not be checked here; the run page lists every AI call." : onlyLocal ? "The sample did not leave this server." : calls.length ? "The sample text went to the AI route named above, with addresses, emails and credentials replaced (user and host names are not)." : "Whether any text left this server is not recorded for this run, so assume it may have."),
        h("li", null, "The sample reader has no step that can call out or change another system, and nothing was closed or suppressed."),
        h("li", null, "For your own alerts: connect a tool, then open any event it sends. The offline rules answer it and you can open a case from it, with nothing to build. No case opens by itself."))));
}

ROUTES.light = {
  title: "First light", live: (arg) => !!arg && !!S.lightWorking,
  async render(arg) {
    S.lightWorking = false;
    const result = arg && /^run_[a-f0-9]+$/.test(arg) ? await lightResult(arg) : null;
    return h("div", null,
      pageHead("First light", result ? "One alert in. A verdict, a case and a briefing out." : "Send one alert in and read what comes out. You do not have to build anything.",
        result ? h("a", { class: "btn", href: "#/light" }, icon("replay"), "Try another sample") : null,
        result && can("hooks.write") ? h("button", { class: "btn", type: "button", onclick: () => openWizard() }, icon("plus"), "Connect a real tool") : null),
      result ? null : h("section", { class: "jewel-hero", "data-theme": "dark", "aria-label": "SANTO", style: "margin-bottom:16px" },
        h("div", { class: "copy-col" }, eyebrow("THE PATRON SAINT OF SECURITY"), tagline("h2"),
          h("p", { class: "lead" }, "Data in. A clear verdict, a case and a plain-language briefing out, with no workflow to build first.")),
        jewel()),
      h("div", { class: "board stack" }, result || [arg ? h("p", { class: "warnline", style: "margin:0" }, icon("alert"), "That is not a first-light run.") : null, lightPicker(), nightCard()]));
  },
};
