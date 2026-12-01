// ===== Home: the live pipeline (events -> runs -> approvals -> cases), what needs you, what just happened =====

let verifyCache = { at: 0, v: null };
async function auditVerify(force = false) {
  if (force || !verifyCache.v || Date.now() - verifyCache.at > 30_000) verifyCache = { at: Date.now(), v: await api("GET", "/api/audit/verify") };
  return verifyCache.v;
}
function greeting() { const hr = new Date().getHours(); return hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening"; }

ROUTES.home = {
  title: "Home", live: true,
  async render() {
    const [events, runs, cases, chain, po, brief, queue, failedRuns500, unsureRuns500] = await Promise.all([api("GET", "/api/events?limit=500"), api("GET", "/api/runs?limit=500"), api("GET", "/api/cases?limit=500"), auditVerify(),
      can("users.manage") ? api("GET", "/api/posture").catch(() => null) : Promise.resolve(null), // admin only: a 403 just hides the card
      api("GET", "/api/briefing?hours=24").catch(() => null), // a failure is said on the card, never read as "nothing needs you"
      api("GET", "/api/queue").catch(() => null),
      api("GET", "/api/runs?status=failed&limit=500").catch(() => null), // the newest 500 of every status can miss an old failure within hours
      api("GET", "/api/runs?unconfirmed=1&limit=" + UNSURE_ASKED).catch(() => null)]);
    await refreshCounts();
    const drafted = can("workflows.write") ? await homeDraftData() : null;
    const running = runs.filter((r) => r.status === "running" || r.status === "queued").length;
    const failed = runs.filter((r) => r.status === "failed").length;
    const open = cases.filter((c) => c.status === "open");
    const pend = S.approvals;

    const setup = [
      { done: sourceHooks().length > 0, t: "Connect a tool", d: "Create a hook: a unique, signed URL any tool can send to.", act: () => openWizard(), label: "Connect" },
      { done: events.length > 0, t: "Receive your first event", d: "Send a sample or point a real tool at the hook. Its shape is learned automatically.", act: () => (sourceHooks()[0] ? go("hooks", sourceHooks()[0].id) : openWizard()), label: "Send one" },
      { done: S.workflows.length > 0, t: "Automate it", d: "Build a workflow from the learned fields. No JSON required.", act: () => go("library"), label: "Pick a template" },
      { done: runs.length > 0, t: "Watch it run", d: "Every step, every AI answer and every human decision lands on the audit chain.", act: () => go("runs"), label: "Open runs" },
      { done: !(S.me && S.me.bootstrap), t: "Sign in as yourself", d: "Create your admin account. The break-glass bootstrap token stops working and every action carries a real name.", act: () => go("access"), label: "Create account" },
    ];
    const setupDone = setup.every((s) => s.done);

    const needs = pend.length
      ? h("div", { class: "list" }, pend.slice(0, 5).map((a) => h("button", { class: "li", type: "button", onclick: () => go("approvals") },
          h("span", { class: "dot", style: "--c:var(--c-pink)" }, icon("approve")), h("span", null, h("div", { class: "ttl" }, a.message.replace(/ \[[a-z0-9-]+\]/g, "")), h("div", { class: "sub" }, "waiting " + ago(a.requested_at))), h("span", { class: "b warn" }, "Decide"))))
      : S.countsFailed ? notLoaded("Pending approvals") : h("p", { class: "muted", style: "margin:4px 0" }, "No approval is waiting. Workflows pause here whenever they want to act.");

    // one question: what needs me now. The headline never says "nothing" unless everything was read (homeHeadline).
    const needEvents = brief ? (brief.needs_you_events ?? brief.needs_you_total) : 0;
    const title = S.countsFailed || (events.length && !brief) ? "Here is where things stand."
      : pend.length ? plural(pend.length, "decision") + " waiting for you."
      : needEvents ? plural(needEvents, "event") + (needEvents === 1 ? " needs you." : " need you.") : greeting() + ".";
    const toApprovals = pend.length ? h("a", { class: "btn primary lg", href: "#/approvals" }, "Review approvals", icon("arrow")) : null;
    const toBriefing = events.length ? h("a", { class: "btn lg " + (pend.length ? "outline" : "primary"), href: "#/briefing", onclick: () => store.set("briefing.hours", "24") }, "Read the briefing") : null;
    const connect = !events.length && can("hooks.write") ? h("button", { class: "btn primary lg", type: "button", onclick: () => openWizard() }, icon("plus"), "Connect a tool") : null;
    const stat = (route, n, word) => h("a", { href: "#/" + route }, h("b", null, String(n)), " " + word);
    const fold = (title, note, ...content) => h("details", { class: "fold", "data-fold": "home:" + title }, h("summary", null, h("h2", null, title), h("span", { class: "muted" }, note)), h("div", { class: "fold-body" }, content));

    return h("div", { class: "home" },
      h("header", { class: "hero" }, h("p", { class: "gold-badge" }, "✦ The patron saint of security"),
        h("h1", null, title),
        h("p", { class: "hero-sub" }, homeHeadline({ countsFailed: S.countsFailed, pending: title.includes("waiting for you") ? 0 : pend.length, events: events.length, brief })),
        toApprovals || toBriefing || connect ? h("div", { class: "hero-acts" }, toApprovals, toBriefing, connect) : null),
      queue && queue.saturated ? queueWarning(queue) : null,
      cutOffNotice(failedRuns500),
      unsureNotice(unsureRuns500),
      events.length ? homeNeeds(brief, unsureEvents(unsureRuns500)) : null,
      // a fresh install is the first run: the jewel greets here too, until the first event arrives
      events.length ? null : h("section", { class: "jewel-hero", "data-testid": "light-card", "data-theme": "dark", "aria-labelledby": "light-card-h" },
        h("div", { class: "copy-col" }, h("h2", { class: "tagline", id: "light-card-h" }, "Light in.", h("br"), h("em", null, "Color"), " out."),
          h("p", { class: "lead" }, "Send a simulated alert and get a verdict, a case and a written briefing. Nothing to build."),
          h("div", null, h("a", { class: "btn primary", href: "#/light" }, icon("bolt"), "First light"))),
        jewel()),
      pend.length || S.countsFailed ? h("section", { class: "group", "aria-labelledby": "needs-h" }, h("div", { class: "group-head" }, h("h2", { id: "needs-h" }, "Waiting for your approval")), needs) : null,
      drafted ? homeDrafted(drafted) : null,
      h("div", { class: "statline" },
        stat("events", events.length, "events"), stat("runs", runs.length, failed ? "runs, " + failed + " failed" : "runs"), stat("cases", open.length, "open cases"),
        h("a", { href: "#/audit", class: chain.ok ? "" : "broken" }, chain.ok ? "Audit chain verified" : "Chain broken at " + chain.brokenAt),
        running ? h("span", null, running + " running") : null),
      h("div", { class: "group folds" },
        setupDone ? null : fold("Finish setup", setup.filter((s) => s.done).length + " of " + setup.length + " done",
          h("ol", { class: "list plain" }, setup.filter((s) => !s.done).map((s) => h("li", { class: "li", style: "cursor:default" },
            h("span", { class: "sdot" }), h("span", null, h("div", { class: "ttl" }, s.t), h("div", { class: "sub", style: "white-space:normal" }, s.d)),
            h("button", { class: "btn sm", type: "button", onclick: s.act }, s.label))))),
        po ? postureCard(po) : null,
        fold("Recent activity", "",
          S.feed.length ? h("div", { class: "feed", role: "log", "aria-live": "off" }, S.feed.slice(0, 20).filter((e) => e.action !== "step").map((e) => feedRow(e, false)))
            : h("p", { class: "muted" }, "Quiet so far."),
          h("a", { href: "#/audit", class: "btn sm ghost" }, "Full audit", icon("arrow")))));
  },
};
const HOME_BRIEF_ROWS = 3;
// The one line under the greeting. It only says nothing needs a person when everything that came in was read.
function homeHeadline({ countsFailed, pending, events, brief }) {
  const decisions = countsFailed ? "What is waiting for your approval could not be checked just now." : pending ? `${plural(pending, "decision")} waiting on you.` : "";
  if (!events) return decisions || "Let's connect your first tool. It takes about two minutes.";
  const need = !brief ? "The briefing could not be loaded, so what needs a person is not known."
    : brief.needs_you_total ? `${plural(brief.needs_you_events ?? brief.needs_you_total, "event")} from the last 24 hours ${(brief.needs_you_events ?? brief.needs_you_total) === 1 ? "needs" : "need"} a person.`
    : brief.not_read ? `Nothing needs a person among the events read so far. ${plural(brief.not_read, "event")} ${brief.not_read === 1 ? "has" : "have"} not been read.`
    : brief.received ? "Nothing from the last 24 hours needs a person by the offline rules. Routine is not proof."
    : "No event arrived in the last 24 hours.";
  return decisions ? decisions + " " + need : need;
}
// CELIA's picks lead (one can be a row the briefing's list cut); the briefing's own order fills the places left, so a
// short pick never hides the other rows, SIMULATED ones included.
function homeRows(b) {
  const picked = b.do_first || [], ids = new Set(picked.map((i) => i.event_id));
  return [...picked, ...b.needs_you.filter((i) => !ids.has(i.event_id))].slice(0, HOME_BRIEF_ROWS);
}
// The top of the Briefing, on Home. Same rows and same server answer as the Briefing screen.
function homeNeeds(b, doubted) {
  if (!b) return notLoaded("The briefing");
  const rows = homeRows(b);
  if (!rows.length) return null;
  const more = b.needs_you_total - rows.length;
  return h("section", { class: "group", "aria-labelledby": "home-brief-h", "data-testid": "home-needs" },
    h("div", { class: "group-head" }, h("h2", { id: "home-brief-h" }, "Needs you first"), h("a", { class: "textlink", href: "#/briefing", onclick: () => store.set("briefing.hours", "24") }, "Whole briefing")),
    h("ol", { class: "home-rows" }, rows.map((i) => homeRow(i, doubted))),
    h("p", { class: "group-note" }, `${more > 0 ? plural(more, "more row") + " in the briefing. " : ""}${b.not_read ? plural(b.not_read, "event") + " not read yet. " : ""}Read by fixed offline rules, not a model.${rows.some((i) => i.score !== undefined) ? " CELIA picked the rows marked Do first, by fixed points." : ""}`));
}
// Home's short row: the title, how it was read, and the way in. The reasons and the case button are on the answer and the briefing.
function homeRow(i, doubted) {
  return h("li", { "data-brief-row": i.event_id },
    h("button", { type: "button", onclick: () => openEvent(i.event_id) },
      h("i", { class: "mark " + (ANSWER_TONE[i.verdict] ?? "warn"), "aria-hidden": "true" }),
      h("span", { class: "what" }, h("b", null, rowName(i)),
        h("span", null, [i.verdict, i.severity, ago(i.received_at), doubted && doubted.has(i.event_id) ? UNSURE_WORDS : null, i.score !== undefined ? "do first" : null, i.case_id ? "has a case" : null, i.alike ? "+" + i.alike + " alike" : null, i.simulated ? "SIMULATED" : null, i.complete ? null : "partly read"].filter(Boolean).join(" · "))),
      h("span", { class: "go", "aria-hidden": "true" }, "Read")));
}
// What SANTO has drafted and nobody has turned on, so a person does not have to open each hook to find it. Listing drafts
// saves and runs nothing. At most DRAFT_HOOKS hooks are asked; Home redraws on every record, so an answer is kept briefly.
const DRAFT_HOOKS = 8;
let draftCache = { key: "", at: 0, p: null };
function homeDraftData() {
  const hooks = sourceHooks().filter((x) => x.enabled && x.name !== LIGHT_HOOK);
  const asked = hooks.slice(0, DRAFT_HOOKS);
  const key = [S.me && S.me.name, S.writes, ...asked.map((x) => x.id), ...S.workflows.map((w) => w.id + ":" + w.version)].join("|");
  if (draftCache.key !== key || Date.now() - draftCache.at > 30_000) {
    const p = Promise.all(asked.map((hook) => api("GET", `/api/hooks/${hook.id}/drafts`).then((r) => ({ hook, r }), () => ({ hook, r: null }))));
    const mine = { key, at: Date.now(), p };
    draftCache = mine;
    p.then((list) => { if (list.some((x) => !x.r)) mine.at = 0; }); // a failed answer is asked again, never kept
  }
  return draftCache.p.then((list) => ({ list, unasked: hooks.length - asked.length }));
}
// One row per hook with something to read. "failed" is how many hooks could not be asked: that is not "nothing drafted".
function draftRows(list) {
  const rows = list.filter((x) => x.r && x.r.drafts.length).map(({ hook, r }) => {
    const ready = r.drafts.filter((d) => d.readiness.ready).length, waiting = r.drafts.length - ready;
    return { id: hook.id, title: `${hook.name}: ${plural(r.drafts.length, "automation")} drafted`, ready,
      detail: [ready ? ready + " ready to read and turn on" : null, waiting ? waiting + (waiting === 1 ? " needs" : " need") + " setup first" : null, r.not_shown ? r.not_shown + " more not listed" : null, "off until a person turns one on"].filter(Boolean).join(" · ") };
  }).sort((a, b) => (b.ready > 0) - (a.ready > 0));
  return { rows, failed: list.filter((x) => !x.r).length };
}
const HOME_DRAFT_ROWS = 3;
function homeDrafted({ list, unasked }) {
  const { rows, failed } = draftRows(list);
  if (!rows.length) return failed ? notLoaded("What SANTO drafted") : null;
  const notes = [rows.length > HOME_DRAFT_ROWS ? plural(rows.length - HOME_DRAFT_ROWS, "more hook") + " with drafts, under Hooks." : null,
    failed ? plural(failed, "hook") + " could not be checked." : null, unasked > 0 ? plural(unasked, "more hook") + " not checked here." : null, "Nothing here is saved or running."];
  return h("section", { class: "group", "aria-labelledby": "home-drafts-h", "data-testid": "home-drafts" },
    h("div", { class: "group-head" }, h("h2", { id: "home-drafts-h" }, "SANTO built these for you"), h("a", { class: "textlink", href: "#/hooks" }, "All hooks")),
    h("ol", { class: "home-rows" }, rows.slice(0, HOME_DRAFT_ROWS).map((r) => h("li", { "data-draft-hook": r.id },
      h("button", { type: "button", onclick: () => go("hooks", r.id) }, h("i", { class: "mark", "aria-hidden": "true" }),
        h("span", { class: "what" }, h("b", null, r.title), h("span", null, r.detail)), h("span", { class: "go", "aria-hidden": "true" }, "Read"))))),
    h("p", { class: "group-note" }, notes.filter(Boolean).join(" ")));
}
// Security posture (admin only): every setting that weakens the stance, worst first, each with its exact fix.
function postureCard(po) {
  const f = po.findings || [];
  return h("details", { class: "fold", "data-posture": "", "data-fold": "home:posture" },
    h("summary", null, h("h2", { id: "posture-h" }, "Security posture"), h("span", { class: "state " + (f.length ? (po.ok ? "warn" : "bad") : "ok") }, f.length ? plural(f.length, "finding") : "No findings")),
    h("div", { class: "fold-body" },
      f.length ? h("ul", { class: "list plain" }, f.slice(0, 5).map((x) => h("li", { class: "li", style: "cursor:default;align-items:flex-start" },
        h("span", { class: "state " + (x.severity === "critical" || x.severity === "high" ? "bad" : "warn") }, x.severity),
        h("span", { style: "min-width:0;overflow-wrap:anywhere" }, h("div", { class: "ttl", style: "white-space:normal" }, x.title), h("div", { class: "sub", style: "white-space:normal" }, "Fix: " + x.fix),
          // the console can do this one itself; the check's own words describe the API and the offline tool
          x.id === "secrets.unscoped" ? h("a", { class: "textlink", href: "#/settings" }, "Or set each limit in Settings") : null)))): h("p", { class: "muted" }, `${(po.checked || []).length} checks passed on this install.`),
      f.length > 5 ? h("p", { class: "muted" }, `${f.length - 5} more: run node server/security/posture.ts for the full list.`) : null));
}
