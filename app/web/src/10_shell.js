// ===== shell: theme, login, layout, live feed, command palette, shortcuts =====

function applyTheme(t) {
  S.theme = t === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", S.theme);
  store.set("theme", S.theme);
  const b = $("#theme-btn");
  if (b) { b.replaceChildren(icon(S.theme === "dark" ? "sun" : "moon"), S.theme === "dark" ? "Light" : "Dark"); b.setAttribute("aria-label", "Switch to " + (S.theme === "dark" ? "light" : "dark") + " theme"); }
}
const toggleTheme = () => applyTheme(S.theme === "dark" ? "light" : "dark");

// ---------- login ----------
function logout(reason) {
  // revoke the session server-side too (best effort; a rejected token has nothing to revoke)
  if (S.token && reason === "Disconnected.") fetch(BASE + "/api/logout", { method: "POST", headers: { authorization: "Bearer " + S.token } }).catch(() => {});
  S.token = null; S.me = null;
  forgetShownSecret();
  tourStop();
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  stopLive();
  showLogin(reason);
}
// Two ways in: a user's name + password (POST /api/login issues a session token), or an API token (the bootstrap
// token printed at first start works until the first user exists). Either way the token stays in this tab and
// travels only as an Authorization header, never a cookie.
function showLogin(reason) {
  let mode = store.get("login.mode", "token");
  const err = h("p", { role: "alert", class: "muted", style: "margin:0;min-height:1.5em;color:var(--bad)" }, reason || "");
  const box = h("div", { class: "stack" });
  const enter = async (token) => {
    const r = await fetch(BASE + "/api/me", { headers: { authorization: "Bearer " + token } });
    if (!r.ok) throw new Error(r.status === 401 ? "That token was not accepted." : "HTTP " + r.status);
    S.token = token;
    try { sessionStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
    store.set("login.mode", mode);
    boot();
  };
  const draw = () => {
    const tabs = h("div", { class: "chips", role: "group", "aria-label": "Sign-in method" }, [["user", "Name and password"], ["token", "API token"]].map(([k, l]) => h("button", { type: "button", class: "chip", "aria-pressed": mode === k ? "true" : "false", onclick: () => { mode = k; err.textContent = ""; draw(); } }, l)));
    let form;
    if (mode === "token") {
      const inp = h("input", { class: "input mono", id: "tok", type: "password", autocomplete: "off", required: true, placeholder: "paste the token", "aria-describedby": "tok-hint" });
      form = h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); try { await enter(inp.value.trim()); } catch (x) { err.textContent = x.message; inp.focus(); } } },
        h("div", { class: "field" }, h("label", { for: "tok" }, "API token"), inp,
          h("span", { class: "hint", id: "tok-hint" }, "Printed in the terminal at first start and saved in ", h("span", { class: "mono" }, "data\\api.token"), ". It stops working once the first user exists.")),
        err, h("button", { class: "btn primary", type: "submit" }, "Connect", icon("arrow")));
    } else {
      const nm = h("input", { class: "input", id: "lg-name", autocomplete: "username", required: true, maxlength: "60" });
      const pw = h("input", { class: "input", id: "lg-pass", type: "password", autocomplete: "current-password", required: true });
      form = h("form", { class: "stack", onsubmit: async (e) => {
        e.preventDefault();
        try {
          const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: nm.value.trim(), password: pw.value }) });
          const j = await r.json().catch(() => ({}));
          if (r.status === 429) throw new Error("Too many failed attempts. Try again in 15 minutes.");
          if (!r.ok || !j.token) throw new Error("That name and password did not match.");
          pw.value = "";
          await enter(j.token);
        } catch (x) { err.textContent = x.message; pw.focus(); }
      } },
        h("div", { class: "field" }, h("label", { for: "lg-name" }, "Name"), nm), h("div", { class: "field" }, h("label", { for: "lg-pass" }, "Password"), pw),
        err, h("button", { class: "btn primary", type: "submit" }, "Sign in", icon("arrow")));
    }
    box.replaceChildren(tabs, form);
    const f = form.querySelector("input"); if (f) f.focus();
  };
  document.title = "Sign in · SANTO";
  // the page's hero, on its dark ground in either theme
  document.body.replaceChildren(h("main", { class: "login", id: "main", "data-theme": "dark" },
    h("p", { class: "wordmark" }, "SANTO"),
    h("div", { class: "login-copy" },
      eyebrow("THE PATRON SAINT OF SECURITY"),
      tagline("h1"),
      h("p", { class: "login-sub" }, "Signals in. A verdict, a case and a plain-language briefing out, with nothing to build first. Nothing acts without you."),
      h("section", { class: "board", "aria-labelledby": "signin-h" }, h("h2", { id: "signin-h" }, "Connect to your console"), box)),
    jewel()),
    h("div", { class: "toasts", id: "toasts", role: "status", "aria-live": "polite" }));
  draw();
}

// ---------- layout ----------
const NAV = [
  ["Operate", [["home", "Home", "home"], ["light", "First light", "bolt"], ["briefing", "Briefing", "log"], ["approvals", "Approvals", "approve"], ["runs", "Runs", "run"], ["cases", "Cases", "case"], ["events", "Events", "event"], ["reports", "Reports", "chart"]]],
  ["Build", [["hooks", "Hooks", "hook"], ["power", "POWER", "ai"], ["workflows", "Workflows", "wf"], ["library", "Library", "library"], ["tables", "Data tables", "set"]]],
  ["Trust", [["audit", "Audit chain", "chain"], ["celia", "Agent gate", "shield"], ["learn", "Learn", "learn"], ["access", "People", "people"], ["settings", "Settings", "settings"], ["setup", "Set up", "check"], ["developer", "Developer Mode", "wf"]]],
];
// Five places up front; everything else is one click down under More (and in the command palette).
const PRIMARY = [["home", "Home", "home"], ["approvals", "Approvals", "approve"], ["cases", "Cases", "case"], ["workflows", "Automations", "wf"], ["audit", "Trust", "chain"]];
function layout() {
  const link = ([r, label, ic]) => h("a", { href: "#/" + r, "data-route": r }, icon(ic), label, r === "approvals" ? h("span", { class: "n", id: "nav-n-approvals" }) : null);
  const top = new Set(PRIMARY.map(([r]) => r));
  const more = h("details", { class: "more" },
    h("summary", { "aria-label": "More places" }, icon("menu"), h("span", null, "More")),
    h("div", { class: "sheet-more" }, NAV.map(([g, items]) => h("div", { class: "col" }, h("div", { class: "grp", "aria-hidden": "true" }, g), items.filter(([r]) => !top.has(r)).map(link)))));
  // the dock: five places and More, floating over the work
  const nav = h("nav", { class: "nav dock", "aria-label": "Main" }, PRIMARY.map(link), more);
  more.addEventListener("click", (e) => { if (e.target.closest("a")) more.open = false; });
  document.addEventListener("click", (e) => { if (more.open && !more.contains(e.target)) more.open = false; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && more.open) { more.open = false; more.querySelector("summary").focus(); } });
  // icons swell toward the pointer; not for touch, and not when motion is reduced
  if (!wantsStill() && matchMedia("(hover: hover)").matches) {
    const items = () => nav.querySelectorAll(":scope > a, :scope > .more > summary");
    nav.addEventListener("pointermove", (e) => items().forEach((el) => {
      const r = el.getBoundingClientRect(), near = Math.max(0, 1 - Math.abs(e.clientX - (r.left + r.width / 2)) / 150);
      el.style.setProperty("--swell", (1 + 0.22 * Math.sin((near * Math.PI) / 2)).toFixed(3));
    }));
    nav.addEventListener("pointerleave", () => items().forEach((el) => el.style.removeProperty("--swell")));
  }
  const account = h("div", { class: "side-foot" },
    h("span", { class: "pill", id: "live-pill", title: "Live updates from the audit chain" }, h("i"), "Connecting"),
    h("button", { class: "btn sm ghost", id: "theme-btn", type: "button", onclick: toggleTheme }),
    S.me ? h("span", { class: "who", title: (S.me.bootstrap ? "Bootstrap admin" : S.me.name) + " · " + S.me.role + (S.info && S.info.ai_provider ? " · AI: " + S.info.ai_provider : "") },
      h("span", { class: "avatar", "aria-hidden": "true" }, (S.me.name || "?").slice(0, 1).toUpperCase()), h("b", null, S.me.bootstrap ? "Bootstrap admin" : S.me.name)) : null,
    h("button", { class: "btn icon ghost", type: "button", onclick: () => logout("Disconnected."), "aria-label": "Disconnect" }, icon("x")));
  const toplinks = h("nav", { class: "toplinks", "aria-label": "Sections" }, PRIMARY.map(([r, label]) => h("a", { href: "#/" + r, "data-route": r }, label)));
  if (can("hooks.write")) account.prepend(h("button", { class: "glass-cta", type: "button", onclick: () => openWizard() }, "Connect a tool", icon("arrow")));
  if (S.info && S.info.claude_url) account.prepend(h("a", { class: "claude-cta", href: "#/claude", "data-route": "claude" }, icon("ai"), h("span", null, "Claude")));
  account.prepend(h("button", { class: "btn sm ghost", id: "ana-btn", type: "button", onclick: () => anaPanel() }, icon("ai"), h("span", null, "Ask ANA")));
  const bar = h("header", { class: "top" },
    h("a", { class: "wordmark", href: "#/home" }, "SANTO"),
    toplinks,
    h("button", { class: "search", type: "button", onclick: () => openPalette(), "aria-label": "Search or jump to" }, icon("search"), h("span", null, "Search or jump to…"), h("kbd", null, "Ctrl K")),
    account);
  // the page's jewel, fixed behind the glass
  const backdrop = h("div", { class: "backdrop", "aria-hidden": "true" }, jewel(), wave());
  const shell = h("div", { class: "shell", id: "shell" }, bar,
    h("main", { class: "main", id: "main", tabindex: "-1" }, h("div", { id: "view" })));
  document.body.replaceChildren(h("a", { class: "skip", href: "#main", onclick: (e) => { e.preventDefault(); $("#main").focus(); } }, "Skip to content"), backdrop, shell, nav,
    h("div", { class: "toasts", id: "toasts", role: "status", "aria-live": "polite" }));
  applyTheme(S.theme);
  glideNav(toplinks);
  livingGlass();
}

// ---------- live: the audit chain is the event bus ----------
// Primary channel: GET /api/stream (server-sent events), read with fetch so the token stays in a header (EventSource
// cannot send one). One event per audit row. Fallback: tail /api/audit every 2.5 s, used while the stream is down and
// on servers without it. Both feed ingest(), which drops anything at or below the last seen seq, so the two never double up.
let liveTimer = null, liveBusy = false, softTimer = null, streamCtl = null, streamUp = false, streamRetry = null;
const liveSubs = new Set();
const COUNTS_GAP_MS = 1000, SOFT_WAIT_MS = 400, SOFT_MAX_MS = 2000, STUCK_MS = 30_000;
let countsTimer = null, countsAt = 0, countsBusy = false, countsAgain = false, softSince = 0, softBusy = false, softAgain = false;
const NOTABLE = {
  "approval.requested": ["Approval needed", "A workflow is waiting for a human decision.", "warn", "approve"],
  "case.created": ["Case opened", null, "info", "case"],
  "run.failed": ["Run failed", null, "bad", "alert"],
  "run.dead_lettered": ["Run dead-lettered", null, "bad", "alert"],
  "hook.rejected": ["Request rejected", "A sender failed authentication. Nothing was stored.", "bad", "shield"],
  "egress.denied": ["Egress blocked", "A step tried to reach a host outside its pack.", "bad", "shield"],
  "egress.blocked": ["Egress blocked", null, "bad", "shield"],
  "secret.denied": ["Secret refused", null, "bad", "key"],
  // decoys: nothing legitimate touches one, so these are said even in quiet hours
  "secret.canary_tripped": ["Decoy secret used", null, "bad", "shield"],
  "hook.canary_hit": ["Decoy address called", null, "bad", "shield"],
  // something stopped, was let in the long way round, or may not have happened
  "auth.break_glass": ["Emergency access taken", null, "bad", "key"],
  "workflow.auto_paused": ["A workflow switched itself off", null, "bad", "alert"],
  "workflow.breaker_tripped": ["A workflow hit its action limit", null, "bad", "alert"],
  "compensation.failed": ["A rollback step failed", null, "bad", "alert"],
  "hook.backpressure": ["Events are being refused", null, "bad", "alert"],
  "action.unconfirmed": ["A change was not confirmed", null, "warn", "alert"],
  "source.failed": ["A poll source could not be read", null, "warn", "alert"],
};
function ingest(entries, quiet = false) {
  const fresh = entries.filter((e) => e.seq > S.lastSeq).sort((a, b) => a.seq - b.seq);
  if (!fresh.length) return;
  S.lastSeq = fresh[fresh.length - 1].seq;
  S.feed = [...fresh].reverse().concat(S.feed).slice(0, 120);
  if (quiet) return;
  fresh.forEach((e) => {
    const n = NOTABLE[e.action];
    if (n && (!quietNow() || n[2] === "bad")) toast(n[0], n[1] || describe(e).text, n[2], n[3]);
    liveSubs.forEach((f) => { try { f(e); } catch { /* ignore */ } });
  });
  if (fresh.some((e) => /^(approval|run|hook|workflow)\./.test(e.action))) countsSoon();
  renderSoon();
}
// No request here has a time limit: one that never answers must not stop live updates for good.
const settled = (work) => new Promise((done) => {
  const t = setTimeout(done, STUCK_MS), end = () => { clearTimeout(t); done(); };
  Promise.resolve(work).then(end, end);
});
// A busy hook writes many rows a second. The counts are three requests: one read at a time, a second apart, and one more
// after a read that rows arrived during.
function countsSoon() {
  if (countsBusy) { countsAgain = true; return; }
  if (countsTimer) return;
  countsTimer = setTimeout(async () => {
    countsTimer = null;
    if (!S.token) return; // signed out while it waited
    countsBusy = true; countsAt = Date.now();
    await settled(refreshCounts());
    countsBusy = false;
    if (countsAgain) { countsAgain = false; countsSoon(); }
  }, Math.max(0, countsAt + COUNTS_GAP_MS - Date.now()));
}
// Redraw once the rows pause, and while they do not, still every SOFT_MAX_MS: a timer that only restarts never fires.
// One live redraw at a time: a newer render discards an unfinished one, so a page slower than that would never appear.
function renderSoon() {
  const now = Date.now();
  if (softTimer) clearTimeout(softTimer); else softSince = now;
  softTimer = setTimeout(() => {
    softTimer = null;
    if (softBusy) { softAgain = true; return; }
    const lv = ROUTES[S.route.name].live;
    if (overlayStack.length || !(typeof lv === "function" ? lv(S.route.arg) : lv)) return;
    softBusy = true;
    settled(render(true)).then(() => { softBusy = false; if (softAgain) { softAgain = false; renderSoon(); } });
  }, Math.max(0, Math.min(SOFT_WAIT_MS, softSince + SOFT_MAX_MS - now)));
}
async function pollLive(first = false) {
  if (liveBusy || !S.token) return;
  liveBusy = true;
  try {
    const rows = await api("GET", "/api/audit?limit=60");
    ingest(rows.map((r) => ({ ...r, data: safeParse(r.data_json) })), first);
    if (!streamUp) setLive("live");
  } catch (e) { if (e.status !== 401) setLive("offline"); }
  finally { liveBusy = false; }
}
async function openStream() {
  if (!S.token || streamCtl) return;
  const ctl = new AbortController(); streamCtl = ctl;
  try {
    const r = await fetch(BASE + "/api/stream", { headers: { authorization: "Bearer " + S.token, accept: "text/event-stream" }, signal: ctl.signal, cache: "no-store" });
    if (r.status === 404) { streamCtl = null; return; } // older server: polling only
    if (!r.ok || !r.body) throw new Error("HTTP " + r.status);
    streamUp = true; setLive("live");
    await pollLive(); // catch up anything between the last poll and the stream opening
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
        if (data) { try { ingest([JSON.parse(data)]); } catch { /* malformed frame: skip */ } }
      }
    }
  } catch { /* aborted or dropped: fall through to retry */ }
  streamUp = false; streamCtl = null;
  if (S.token && !ctl.signal.aborted) { clearTimeout(streamRetry); streamRetry = setTimeout(openStream, 3000); }
}
const safeParse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
function setLive(state) {
  S.live = state;
  const p = $("#live-pill"); if (!p) return;
  p.className = "pill " + (state === "live" ? "ok live" : state === "offline" ? "bad" : "");
  p.title = streamUp ? "Live: streaming from the audit chain" : "Live: polling the audit chain";
  p.replaceChildren(h("i"), state === "live" ? "Live" : state === "offline" ? "Offline" : "Connecting");
}
function startLive() {
  stopLive();
  pollLive(true).then(openStream);
  // the poll is the safety net: every 2.5 s while the stream is down, every 30 s while it is up
  let n = 0;
  liveTimer = setInterval(() => { n++; if (!document.hidden && (!streamUp || n % 12 === 0)) pollLive(); }, 2500);
}
function stopLive() { if (liveTimer) clearInterval(liveTimer); liveTimer = null; if (streamCtl) streamCtl.abort(); streamCtl = null; streamUp = false; clearTimeout(streamRetry); }
async function refreshCounts() {
  try {
    const [ap, hooks, wfs] = await Promise.all([api("GET", "/api/approvals?status=pending&limit=500"), api("GET", "/api/hooks"), api("GET", "/api/workflows")]);
    S.approvals = ap; S.hooks = hooks; S.workflows = wfs; S.countsFailed = false;
    const n = $("#nav-n-approvals"); if (n) n.textContent = ap.length ? String(ap.length) : "";
  } catch { S.countsFailed = true; /* the lists above are now stale or empty: screens must not read them as "none" */ }
}
const hookName = (id) => (id === "*" ? "any hook" : (S.hooks.find((x) => x.id === id) || {}).name || id);
const wfName = (id) => (S.workflows.find((x) => x.id === id) || {}).name || id;

const who = (a) => String(a || "").replace(/^(human|user):/, "");
// A role's id in words ("backup-server" -> "backup server"). The id is from the server's fixed list.
const roleWords = (id) => String(id || "no role recorded").replace(/-/g, " ");
const consumerName = (c) => (c && c.pack ? "pack " + c.pack : c && c.workflow ? wfName(c.workflow) : "something unnamed");
const limitWords = (s) => [[(s.workflows || []).length, "workflow or source", "workflows or sources"], [(s.packs || []).length, "pack", "packs"]].filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(" and ") || "nothing";
// Plain-language narration of one audit entry. Values are shown as text only.
function describe(e) {
  const d = e.data || {};
  const T = (text, ic, c, link) => ({ text, ic, c, link });
  switch (e.action) {
    case "event.received": return T(`Event received on ${hookName(d.hook)} (${d.bytes ?? "?"} bytes, ${d.auth})`, "event", "var(--c-blue)", ["events", d.event]);
    case "hook.rejected": return T(`Rejected an unauthenticated request to ${hookName(d.hook)}: ${d.reason}`, "shield", "var(--bad)");
    case "hook.rate_limited": return T(`Rate limit hit on ${hookName(d.hook)}`, "clock", "var(--warn)");
    case "hook.created": return T(`Hook created (${d.auth})`, "hook", "var(--c-blue)", ["hooks"]);
    case "hook.enabled": return T(`Hook ${hookName(d.hook)} ${d.enabled ? "enabled" : "paused"}`, "hook", "var(--c-blue)");
    case "hook.secret_rotated": return T(`Secret rotated for ${hookName(d.hook)}`, "key", "var(--c-blue)");
    case "run.queued": return T(`${wfName(d.workflow)} started`, "run", "var(--c-purple)", ["runs", d.run]);
    case "run.succeeded": return T(`Run finished`, "check", "var(--ok)", ["runs", d.run]);
    case "run.failed": return T(`Run failed: ${d.error || "error"}`, "alert", "var(--bad)", ["runs", d.run]);
    case "run.rejected": return T(`Run stopped by a human`, "x", "var(--bad)", ["runs", d.run]);
    case "run.waiting_approval": return T(`Run is waiting for approval`, "wait", "var(--c-pink)", ["approvals"]);
    case "step": return T(`Step ${d.step} (${d.type}) ${d.status}${d.error ? ": " + d.error : ""}`, d.type === "ai" ? "ai" : "dot", d.status === "failed" ? "var(--bad)" : "var(--idle)", ["runs", d.run]);
    case "approval.requested": return T(`Approval requested in step ${d.step}`, "approve", "var(--c-pink)", ["approvals"]);
    case "approval.approved": return T(`${who(e.actor)} approved${d.note ? ": " + d.note : ""}`, "check", "var(--ok)", ["runs", d.run]);
    case "approval.rejected": return T(`${who(e.actor)} rejected${d.note ? ": " + d.note : ""}`, "x", "var(--bad)", ["runs", d.run]);
    case "case.created": return T(`Case opened (${d.severity})`, "case", "var(--c-orange)", ["cases", d.case]);
    case "workflow.saved": return T(`Workflow ${wfName(d.workflow)} saved as v${d.version}`, "wf", "var(--c-teal)", ["workflows", d.workflow]);
    case "workflow.enabled": return T(`Workflow ${wfName(d.workflow)} ${d.enabled ? "enabled" : "paused"}`, "wf", "var(--c-teal)");
    case "event.replayed": return T(`Event replayed by an operator`, "replay", "var(--c-blue)", ["events", d.event]);
    case "secret.set": return T(`Secret ${d.name} stored (sealed)`, "key", "var(--c-teal)");
    case "egress.denied": return T(`Egress to ${d.host} blocked`, "shield", "var(--bad)", ["runs", d.run]);
    case "trigger_error": return T(`Trigger condition failed in ${wfName(d.workflow)}: ${d.error}`, "alert", "var(--warn)");
    case "packs.loaded": return T(`Integration packs loaded`, "library", "var(--c-teal)", ["library"]);
    case "pack.configured": return T(`Pack ${d.pack} configured`, "library", "var(--c-teal)", ["library"]);
    case "workflow.dry_run": return T(`Dry run of ${wfName(d.workflow)}: nothing was sent`, "run", "var(--c-teal)");
    case "event.deduplicated": return T(`Duplicate event on ${hookName(d.hook)} ignored`, "event", "var(--idle)");
    case "run.dead_lettered": return T(`Run moved to dead letters after retries`, "alert", "var(--bad)", ["runs", d.run]);
    case "run.interrupted": return T(`A restart cut a run off during step ${d.step}. It may or may not have taken effect and was not tried again. Check in the other system`, "alert", "var(--bad)", ["runs", d.run]);
    case "run.recovered": return T(`Run resumed after a restart`, "replay", "var(--c-purple)", ["runs", d.run]);
    case "step.retry": return T(`Retrying step ${d.step}`, "replay", "var(--warn)", ["runs", d.run]);
    case "approval.refused": return T(`Approval refused: ${d.reason || d.error || "not allowed"}`, "shield", "var(--bad)", ["approvals"]);
    case "egress.blocked": return T(`Outbound call to ${d.host || "a private address"} blocked`, "shield", "var(--bad)", ["runs", d.run]);
    case "login.failed": return T(`Failed sign-in for ${d.name}`, "key", "var(--warn)");
    case "login.throttled": return T(`Sign-in throttled for ${d.name}`, "shield", "var(--bad)");
    case "user.role_changed": return T(`Role of ${d.name || d.user} changed to ${d.role || d.to}`, "key", "var(--c-teal)");
    case "secret.used": return T(`Secret ${d.name} used by a step`, "key", "var(--idle)");
    case "secret.denied": return T(`Secret ${d.name} refused to ${consumerName(d.consumer)}: its limit does not include it`, "key", "var(--bad)", ["settings"]);
    case "secret.canary_tripped": return T(`Decoy secret ${d.name} was reached for by ${consumerName(d.consumer)}. Nothing real should use it: find out who set that up`, "shield", "var(--bad)", ["cases"]);
    case "hook.canary_hit": return T(`A decoy webhook address was called (${d.method} from ${d.source})`, "shield", "var(--bad)", ["cases"]);
    case "secret.canary_set": return T(`${who(e.actor)} marked a secret as a decoy`, "shield", "var(--c-teal)", ["settings"]);
    case "auth.break_glass": return T(`${who(e.actor)} took emergency access as ${d.role}. Reason given: ${d.reason}`, "key", "var(--bad)", ["access"]);
    case "auth.break_glass_ended": return T(`${who(e.actor)} ended emergency access`, "key", "var(--c-teal)", ["access"]);
    case "workflow.auto_paused": return T(`${wfName(d.workflow)} switched itself off at its limit of ${d.limit} runs a minute. Events are still stored; none starts it until someone turns it on`, "alert", "var(--bad)", ["workflows", d.workflow]);
    case "workflow.breaker_tripped": return T(`${wfName(d.workflow)} reached its limit of ${d.cap} actions an hour, and a run was stopped before its next one`, "alert", "var(--bad)", ["runs", d.run]);
    case "compensation.failed": return T(`Undoing with ${d.undo} failed: ${d.error}. What it was undoing may still be in place`, "alert", "var(--bad)", ["runs", d.run]);
    case "hook.backpressure": return T(`${hookName(d.hook)} is refusing events because the run queue is full. A refused event is not stored`, "alert", "var(--bad)", ["runs"]);
    case "run.checked": return T(`${who(e.actor)} recorded that they checked the other system for a run${d.note ? ": " + d.note : ""}`, "check", "var(--c-teal)", ["runs", d.run]);
    case "action.unconfirmed": return T(`The reply to ${d.action} does not show that the service accepted the change. Check in the other system`, "alert", "var(--warn)", ["runs", d.run]);
    case "source.failed": return T(`A poll source could not be read: ${d.error}. Next try in ${d.retry_in_s} s`, "alert", "var(--warn)");
    case "schedule.fired": return T(`${wfName(d.workflow)} started on its schedule${d.missed ? `. ${d.missed} more of its times had passed too; it ran once for all of them` : ""}`, "clock", "var(--c-blue)", ["events", d.event]);
    case "secret.scoped": return T(d.scopes ? `${who(e.actor)} limited secret ${d.name} to ${limitWords(d.scopes)}` : `${who(e.actor)} removed the limit on secret ${d.name}`, "key", "var(--c-teal)", ["settings"]);
    case "memory.added": return T(`${who(e.actor)} confirmed what ${d.value} is: ${roleWords(d.role)}`, "check", "var(--c-teal)", ["settings"]);
    case "memory.reconfirmed": return T(`${who(e.actor)} confirmed again what ${d.value} is: ${roleWords(d.role)}`, "check", "var(--c-teal)", ["settings"]);
    case "memory.removed": return T(`${who(e.actor)} removed what was confirmed about ${d.value}: ${roleWords(d.role)}`, "trash", "var(--c-teal)", ["settings"]);
    default: {
      const [obj, verb] = e.action.split(".");
      const nice = (obj + " " + (verb || "")).replace(/_/g, " ").trim();
      const link = d.case ? ["cases", d.case] : d.run ? ["runs", d.run] : d.event ? ["events", d.event] : null;
      return T(`${nice.charAt(0).toUpperCase() + nice.slice(1)}${e.actor && !/^(engine|system|ingress)$/.test(e.actor) ? " by " + who(e.actor) : ""}`, obj === "case" ? "case" : "dot", obj === "case" ? "var(--c-orange)" : "var(--idle)", link);
    }
  }
}
function feedRow(e, isNew) {
  const d = describe(e);
  const link = d.link ? () => go(d.link[0], d.link[1] || "") : null;
  const textEl = link ? h("button", { class: "linkbtn", style: "text-decoration:none;color:inherit;font-weight:500;text-align:left", onclick: link }, d.text) : h("span", null, d.text);
  return h("div", { class: "fe" + (isNew ? " new" : ""), style: `--c:${d.c}` }, h("span", { class: "fi" }, icon(d.ic)), textEl, h("span", { class: "when", title: fmtTime(e.ts) }, ago(e.ts)));
}

// ---------- command palette ----------
function paletteItems() {
  const items = [];
  const A = (sec, label, ic, run, hint) => items.push({ sec, label, ic, run, hint });
  NAV.forEach(([, list]) => list.forEach(([r, label, ic]) => A("Go to", label, ic, () => go(r), GO_KEYS[r] ? "G " + GO_KEYS[r].toUpperCase() : undefined)));
  // an action a role cannot finish is not offered; the server enforces the permission either way
  if (can("hooks.write")) A("Actions", "Connect a new tool (create a hook)", "plus", () => openWizard());
  if (can("workflows.write")) A("Actions", "Build a new workflow", "wf", () => { S.draft = null; go("workflows", "new"); });
  if (S.info && S.info.claude_url) A("Actions", "Talk to Claude Code", "ai", () => go("claude"));
  A("Actions", "Review pending approvals", "approve", () => go("approvals"));
  A("Actions", "Verify the audit chain", "chain", () => go("audit"));
  A("Actions", "Switch light / dark theme", "moon", toggleTheme, "T");
  A("Actions", "Keyboard shortcuts", "dot", showShortcuts, "?");
  S.hooks.forEach((x) => A("Hooks", x.name, "hook", () => go("hooks", x.id), x.id));
  S.workflows.forEach((x) => A("Workflows", x.name, "wf", () => go("workflows", x.id), x.id));
  S.approvals.forEach((x) => A("Approvals", x.message, "approve", () => go("approvals"), short(x.run_id)));
  return items;
}
function openPalette() {
  if (!S.token || overlayStack.length) return;
  let all = paletteItems(), shown = all, sel = 0, close;
  const input = h("input", { "aria-label": "Search commands, hooks and workflows", placeholder: "Type a command, a hook or a workflow…", role: "combobox", "aria-expanded": "true", "aria-controls": "pal-list", autocomplete: "off" });
  const list = h("ul", { id: "pal-list", role: "listbox", "aria-label": "Results" });
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    shown = q ? all.filter((i) => (i.label + " " + i.sec + " " + (i.hint || "")).toLowerCase().includes(q)) : all;
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    let lastSec = "";
    list.replaceChildren(...shown.flatMap((it, i) => {
      const out = [];
      if (it.sec !== lastSec) { lastSec = it.sec; out.push(h("li", { class: "sec", role: "presentation" }, it.sec)); }
      out.push(h("li", { role: "option", id: "pal-" + i, "aria-selected": i === sel ? "true" : "false", onclick: () => pick(i), onmousemove: () => { if (sel !== i) { sel = i; draw(); } } }, icon(it.ic), it.label, it.hint ? h("small", null, it.hint) : null));
      return out;
    }));
    if (!shown.length) list.append(h("li", { class: "sec", role: "presentation" }, "No match"));
    input.setAttribute("aria-activedescendant", shown.length ? "pal-" + sel : "");
    const cur = list.querySelector("[aria-selected='true']"); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" });
  };
  const pick = (i) => { const it = shown[i]; if (!it) return; close(); it.run(); };
  input.addEventListener("input", () => { sel = 0; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % Math.max(1, shown.length); draw(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = (sel - 1 + shown.length) % Math.max(1, shown.length); draw(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(sel); }
  });
  const box = h("div", { class: "palette" }, h("div", { class: "q" }, icon("search"), input, h("kbd", null, "Esc")), list);
  close = openOverlay(box, { label: "Command palette" });
  draw();
}
function showShortcuts() {
  const jumps = NAV.flatMap(([, list]) => list).filter(([r]) => GO_KEYS[r]).map(([r, label]) => ["G then " + GO_KEYS[r].toUpperCase(), label]);
  const rows = [["Ctrl K or /", "Command palette"], ...jumps, ["N", "Connect a new tool"], ["T", "Toggle theme"], ["?", "This list"], ["Esc", "Close a dialog"]];
  modal("Keyboard shortcuts", h("div", { class: "tbl-wrap" }, h("table", null, h("tbody", null, rows.map(([k, v]) => h("tr", null, h("td", null, h("kbd", null, k)), h("td", null, v)))))));
}
let gPending = 0;
// "g" then a key jumps to a page; the palette and the shortcut sheet read the same map
const GO_KEYS = { home: "h", light: "f", briefing: "b", power: "m", approvals: "a", runs: "r", workflows: "w", hooks: "k", events: "e", cases: "c", library: "l", audit: "u", celia: "t", learn: "y", access: "p", settings: "s", tables: "d", reports: "o" };
function onKey(e) {
  if (!S.token) return;
  const t = e.target, typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || overlayStack.length) return;
  if (e.key === "/") { e.preventDefault(); openPalette(); return; }
  if (e.key === "?") { showShortcuts(); return; }
  if (e.key === "t") { toggleTheme(); return; }
  if (e.key === "n") { openWizard(); return; }
  if (e.key === "g") { gPending = Date.now(); return; }
  if (gPending && Date.now() - gPending < 1200) {
    gPending = 0;
    const m = Object.keys(GO_KEYS).find((r) => GO_KEYS[r] === e.key);
    if (m) go(m);
  }
}
