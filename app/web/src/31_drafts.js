// ---------- "SANTO builds it for you": the drafts for one hook (/api/hooks/{id}/drafts) ----------
// SANTO writes the automation; a person reads exactly what would be turned on and presses one button. Nothing is saved
// before that press. The approval carries the hash of what was on screen, so anything that changed since is refused.
function draftsCard(hook) {
  // how often each draft's start condition matched, kept current in place: it moves with new events and changes nothing a
  // person would approve, so it is never offered as an update
  const counted = new Map();
  const recount = (r) => { for (const d of r.drafts) counted.get(d.template_id)?.(d); };
  const ask = () => api("GET", `/api/hooks/${hook.id}/drafts?recent=1`);
  // The page redraws itself when something is recorded, and a dry run is recorded: keep the card that is already on
  // screen, or the result a person is reading disappears a moment after it arrives. One that is still waiting (nothing
  // drafted, or drafted before any event arrived) asks again, in place, once the hook has received more: the event it was
  // waiting for may be the one. Never while a result is on it. One that is settled also asks, but only to find out: a
  // newer answer is offered, never put in place of what is being read.
  const standing = document.querySelector(`[data-testid=drafts][data-hook="${CSS.escape(hook.id)}"]`);
  if (standing) {
    const reading = [...standing.querySelectorAll("[data-draft-out]")].some((x) => x.childNodes.length);
    if (standing.dataset.events !== String(hook.events)) {
      if (standing.dataset.settled === "yes") { standing.dataset.events = String(hook.events); standing.peek(); }
      else if (!reading) { standing.dataset.events = String(hook.events); standing.ask(); }
    }
    return standing;
  }
  const body = h("div", { class: "stack", role: "status", "aria-live": "polite" }, h("p", { class: "muted", style: "margin:0" }, "Looking for what SANTO can build…"));
  // a busy source asks often and mostly hears the same answer. How many events were counted is not shown anywhere, so it
  // alone is not a change.
  const saying = (r) => JSON.stringify({ ...r, drafts: r.drafts.map((d) => ({ ...d, recent: undefined })), coverage: r.coverage && { ...r.coverage, events_seen: !!r.coverage.events_seen } });
  const newer = h("div", { style: "display:contents", "data-drafts-newer": "" });
  let drawn = "", lookedAt = 0, waiting = null;
  // At most one look every 30 s, and one that comes too soon is made later rather than dropped: it may be about the last event.
  const peek = () => {
    if (waiting) return;
    waiting = setTimeout(async () => {
      waiting = null;
      if (!card.isConnected) return;
      lookedAt = Date.now();
      let r;
      try { r = await ask(); } catch { return; /* what is on screen stands; the next event looks again */ }
      if (saying(r) === drawn) { recount(r); return newer.replaceChildren(); }
      if (!newer.childNodes.length) newer.append(h("div", { class: "warnline" }, icon("alert"), h("span", { style: "flex:1;min-width:180px" }, "Newer events changed what SANTO says here."),
        h("button", { class: "btn sm", type: "button", "data-testid": "drafts-update", onclick: () => load() }, "Show the update")));
    }, Math.max(0, lookedAt + 30000 - Date.now()));
  };
  const load = async () => {
    try {
      const r = await ask();
      card.dataset.settled = r.drafts.length && r.coverage && r.coverage.events_seen ? "yes" : "no";
      newer.replaceChildren();
      // the same answer: leave the screen, and what is unfolded on it, alone
      const says = saying(r);
      if (says === drawn) return recount(r);
      drawn = says;
      counted.clear();
      add((body.replaceChildren(), body), [
        r.summary.map((s) => h("p", { class: "muted", style: "margin:0" }, s)),
        // one draft open at a time to start with: the first that is ready, so a phone is not handed every step of every draft at once
        r.drafts.map((d, n) => draftBlock(hook, d, load, n === Math.max(0, r.drafts.findIndex((x) => x.readiness.ready)), counted)),
        r.not_shown ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, `${r.not_shown} more not shown here. The gallery has every playbook.`) : null,
        r.drafts.length ? null : h("p", { class: "muted", style: "margin:0" }, r.coverage && r.coverage.events_seen ? "Connecting a tool under Settings can add drafts." : "No drafts yet. Send this hook a real or sample event, or connect a tool under Settings."),
        coverageBlock(r.coverage, !r.drafts.length)]);
    } catch (e) { drawn = ""; body.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "Drafts could not be loaded: " + e.message)); }
  };
  const card = h("section", { class: "card flat stack", "data-testid": "drafts", "data-hook": hook.id, "data-events": String(hook.events) }, h("h2", null, "SANTO built these for you"),
    h("p", { class: "muted", style: "margin:0" }, "Nothing here is saved or running. Read one, try it on a sample, then turn it on if you agree."), newer, body);
  card.ask = load;
  card.peek = peek;
  load();
  return card;
}

// What a draft's start condition matched among the hook's recent stored events (the server's recent: {checked, matched}).
// Only the condition was read, so it never says a run would have happened.
function recentWords(d) {
  const r = d.recent;
  if (!r) return "";
  if (!r.checked) return "No recent stored event could be checked against its start condition.";
  const among = r.checked === 1 ? "the 1 recent event checked on this hook" : `${r.checked} recent events checked on this hook`;
  const always = !(d.trigger && d.trigger.when);
  if (!r.matched) return `Its start condition matches none of ${among}. That is not a fault by itself: a playbook for something rare should seldom start.`;
  const asks = r.matched > 1 && JSON.stringify(d.steps || []).includes('"type":"approval"') ? " Every run that reaches an approval waits for a person." : "";
  return `${always ? "It has no start condition, so it matches" : "Its start condition matches"} ${r.matched} of ${among}.${asks} Rate limits, dropped repeats and steps that get skipped are not counted.`;
}

function draftBlock(hook, d, reload, open, counted) {
  const often = h("p", { class: "muted", style: "margin:0;font-size:13px", "data-testid": "draft-recent" }, recentWords(d));
  let now = d; // the latest count, for the dialog
  counted.set(d.template_id, (next) => { now = next; often.textContent = recentWords(next); });
  const out = h("div", { class: "stack", role: "status", "aria-live": "polite", "data-draft-out": "" });
  const say = (lines) => out.replaceChildren(h("ul", { class: "errlist" }, lines.map((l) => h("li", null, l))));
  const will = consequences(d.steps, -1);
  const WHY = { changed: "It changed since it was shown. The list has been reloaded: read it again.", already_installed: "It is already installed on this hook.", not_ready: "It is not ready yet.", invalid: "It did not pass the workflow checks.", unknown_template: "That playbook is gone." };
  const approve = h("button", { class: "btn primary", type: "button", disabled: !d.readiness.ready, onclick: async () => {
    if (!(await confirmDialog(`Turn on “${d.title}”?`, "It is saved and switched on. From then on, each event on this hook that matches its trigger starts it. It is recorded under your name." + (now.recent ? " " + recentWords(now) : ""), "Turn it on"))) return;
    approve.disabled = true;
    try {
      await api("POST", `/api/hooks/${hook.id}/drafts/approve`, { drafts: [{ template_id: d.template_id, hash: d.hash }] });
      toast("Turned on", `“${d.title}” is live on ${hook.name}.`, "ok", "check");
      await refreshCounts(); await reload(); render(true);
    } catch (e) {
      approve.disabled = false;
      const refused = e.body && e.body.refused;
      if (e.body && e.body.error === "human_session_required") return say(["Only a person signed in with their own name and password can turn this on. You are connected with a token. Open Access, create your admin user, then sign in with it."]);
      if (!refused) return say([e.message]);
      say(refused.flatMap((x) => [WHY[x.reason] || x.reason, ...(x.problems || [])]));
      if (refused.some((x) => x.reason === "changed" || x.reason === "already_installed")) { const kept = out.cloneNode(true); await reload(); toast("Not turned on", kept.textContent, "warn", "alert"); }
    }
  } }, icon("check"), "Approve and turn on");
  const attempt = h("button", { class: "btn", type: "button", onclick: async () => {
    out.replaceChildren(h("p", { class: "muted", style: "margin:0" }, "Simulating…"));
    try {
      const r = await api("POST", `/api/hooks/${hook.id}/drafts/${d.template_id}/try`, {});
      if (!r.triggered) return say([`The sample “${r.fixture}” would not start this one.`]);
      add((out.replaceChildren(), out), dryRunView(r));
    } catch (e) { say((e.body && e.body.errors) || [e.message]); }
  } }, icon("run"), "Try on a sample (nothing is sent)");
  const why = [d.because.connected.length ? "you connected " + d.because.connected.join(", ") : null, d.because.fields.length ? "this source has sent " + d.because.fields.map(coverageField).join(", ") : null].filter(Boolean).join(", and ");
  return h("article", { class: "stack", style: "gap:8px;border-top:1px solid var(--line);padding-top:12px", "data-testid": "draft-" + d.template_id },
    // everything about a draft, its approve button included, is inside the fold: nobody can approve what is not on screen
    h("details", { open: open ? "" : null }, h("summary", { style: "cursor:pointer" }, h("b", { style: "font-size:15px;margin-right:8px;overflow-wrap:anywhere" }, d.title), d.readiness.ready ? h("span", { class: "b ok" }, icon("check"), "Ready") : h("span", { class: "b warn" }, "Needs setup")),
    h("div", { class: "stack", style: "gap:8px;margin-top:10px" },
    why ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Suggested because " + why + ".") : null,
    d.recent ? often : null,
    d.trigger_never_seen.length ? h("p", { class: "warnline", style: "margin:0" }, icon("alert"), h("span", null, "This source has never sent " + d.trigger_never_seen.map(coverageField).join(", ") + ", so it may not start here.")) : null,
    h("div", { class: "consequence" }, h("div", { class: "lab" }, "Once it is on, each matching event does this"),
      will.map((c) => h("div", { class: "act" }, h("span", { style: c.danger ? "color:var(--c-orange)" : "color:var(--muted)" }, icon(c.ic)), h("div", null, h("b", { style: "display:block" }, c.t), c.d ? h("span", { class: "muted mono", style: "font-size:12px;overflow-wrap:anywhere" }, c.d) : null)))),
    // each pack's own words are always on screen, not folded away: they say whether it was ever tested against the vendor
    d.egress.map((p) => h("div", { class: "stack", style: "gap:2px;font-size:13px;overflow-wrap:anywhere" }, h("b", null, p.name + (p.verified ? "" : " (not verified)")), h("span", { class: "muted" }, p.description), h("span", { class: "muted" }, "May send to: " + (p.hosts.join(", ") || "nowhere yet")))),
    d.web_requests.length ? h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Its own web requests (steps " + d.web_requests.join(", ") + ") send data too. Their addresses are in the exact steps below.") : null,
    d.runs_workflows.length ? h("p", { class: "warnline", style: "margin:0" }, icon("alert"), h("span", null, "It also starts " + d.runs_workflows.join(", ") + ". What those do is not shown here.")) : null,
    h("details", { class: "io" }, h("summary", null, "Exact trigger and steps"), h("pre", { class: "code", style: "max-height:260px" }, pretty({ trigger: d.trigger, steps: d.steps }))),
    d.readiness.ready ? readinessWarnings(d.readiness) : readinessList(d.readiness),
    h("div", { class: "row", style: "flex-wrap:wrap" }, h("button", { class: "btn ghost", type: "button", onclick: () => anaDraft(d) }, icon("ai"), "Explain this"), can("workflows.write") ? attempt : null, can("users.manage") ? approve : h("span", { class: "muted", style: "font-size:13px" }, "An admin turns these on.")),
    out)));
}
