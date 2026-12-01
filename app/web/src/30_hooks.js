// ===== Hooks: listeners, signed curl, learned shapes; the first-run wizard =====

const PRESETS = [
  { id: "generic", label: "Any tool (JSON)", auth: "santo", name: "My security tool", sample: { alert: "Impossible travel", severity: "high", user: "alice@example.com", src_ip: "203.0.113.7", country: "BR" } },
  { id: "github", label: "GitHub", auth: "github", name: "GitHub alerts", sample: { action: "created", alert: { number: 42, severity: "high", rule: { description: "Hardcoded secret in repository" } }, repository: { full_name: "acme/api" } } },
  { id: "slack", label: "Slack", auth: "slack", name: "Slack reports", sample: { type: "event_callback", event: { type: "message", text: "Suspicious login reported by alice", user: "U123" } } },
  { id: "bearer", label: "Simple token", auth: "bearer", name: "Token-auth source", sample: { alert: "Malware detected", severity: "critical", host: "LAPTOP-42", user: "bob@example.com" } },
];
const AUTH_LABEL = { santo: "Signed (HMAC + timestamp)", github: "GitHub signature", slack: "Slack signature", bearer: "Bearer token", none: "Open (no auth)" };

// a tenant's hooks live under its prefix on the ingress port too; add it when the server's answer does not carry it
function ingressBase() {
  const root = ingressRoot();
  return BASE && !root.endsWith(BASE) ? root + BASE : root;
}
// a saved override is a routing choice, so each tenant console keeps its own (they all share one origin's storage)
const INGRESS_KEY = "ingress" + BASE;
function ingressRoot() {
  if (S.info && S.info.ingress_base) return String(S.info.ingress_base).replace(/\/+$/, "");
  const saved = store.get(INGRESS_KEY, "");
  if (saved) return saved.replace(/\/+$/, "");
  const p = Number(location.port || 80);
  return `${location.protocol}//${location.hostname}:${p > 1 ? p - 1 : 4781}`;
}
const hookUrl = (id) => `${ingressBase()}/hook/${id}`;

// A decoy is a URL nothing legitimate calls: the server answers 404, stores nothing, runs nothing and opens a critical case.
// Only roles that manage users are told which hooks are decoys (canary is absent for the rest), so pickers leave them out
// for those roles: a real tool pointed at a decoy would have every alert dropped.
const sourceHooks = (keep) => S.hooks.filter((x) => !x.canary || x.id === keep);

// Learned shape ({"$.a.b": ["string"]}) -> pickable expression paths.
function shapeFields(hook) {
  const shape = (hook && hook.shape) || {};
  return Object.entries(shape).filter(([p]) => p !== "$" && !p.includes("[]") && /^\$(\.[A-Za-z_][A-Za-z0-9_-]*)+$/.test(p))
    .map(([p, types]) => ({ path: "event.body" + p.slice(1), types })).sort((a, b) => a.path.localeCompare(b.path));
}

async function hmacHex(secret, data) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Headers a sender must add, computed in the browser. The secret never leaves this tab.
async function signedHeaders(auth, secret, body) {
  const ts = Math.floor(Date.now() / 1000);
  if (auth === "santo") return { "x-santo-signature": `t=${ts},v1=${await hmacHex(secret, `${ts}.${body}`)}` };
  if (auth === "github") return { "x-hub-signature-256": "sha256=" + (await hmacHex(secret, body)) };
  if (auth === "slack") return { "x-slack-request-timestamp": String(ts), "x-slack-signature": "v0=" + (await hmacHex(secret, `v0:${ts}:${body}`)) };
  if (auth === "bearer") return { authorization: "Bearer " + secret };
  return {};
}
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
async function senderSnippets(hook, secret, body) {
  const hd = await signedHeaders(hook.auth, secret || "", body);
  const url = hookUrl(hook.id);
  const curl = ["curl -sS -X POST " + shq(url), "  -H 'content-type: application/json'", ...Object.entries(hd).map(([k, v]) => "  -H " + shq(`${k}: ${v}`)), "  --data-raw " + shq(body)].join(" \\\n");
  const ps = `Invoke-RestMethod -Method Post -Uri ${psq(url)} -ContentType 'application/json' -Headers @{ ${Object.entries(hd).map(([k, v]) => `${psq(k)} = ${psq(v)}`).join("; ")} } -Body ${psq(body)}`;
  return { curl, ps, timed: hook.auth === "santo" || hook.auth === "slack" };
}
function snippetTabs(sn) {
  let which = "curl";
  const box = h("div", { class: "stack", style: "gap:8px" });
  const draw = () => add((box.replaceChildren(), box), [
    h("div", { class: "chips", role: "group", "aria-label": "Shell" }, [["curl", "bash / curl"], ["ps", "PowerShell"]].map(([k, l]) => h("button", { type: "button", class: "chip", "aria-pressed": which === k ? "true" : "false", onclick: () => { which = k; draw(); } }, l))),
    copyBlock(sn[which], "Copy command"),
    sn.timed ? h("span", { class: "muted", style: "font-size:12.5px" }, "The signature includes a timestamp, so this exact command works for 5 minutes. Replays after that are refused.") : null]);
  draw();
  return box;
}

ROUTES.hooks = {
  title: "Hooks", live: true,
  async render(arg) {
    await refreshCounts();
    if (arg) return hookDetail(arg);
    const hooks = S.hooks;
    return h("div", null,
      pageHead("Hooks", "One universal listener. Each hook is a unique URL that accepts whatever a tool sends, verifies it, stores it immutably and learns its shape.",
        can("hooks.write") && can("users.manage") ? h("button", { class: "btn", type: "button", id: "decoy-new", onclick: () => newDecoy() }, icon("shield"), "Add a decoy URL") : null,
        can("hooks.write") ? h("button", { class: "btn primary", type: "button", onclick: () => openWizard() }, icon("plus"), "Connect a tool") : null),
      h("div", { class: "board" }, S.countsFailed ? notLoaded(hooks.length ? "The latest hooks" : "Your hooks") : null, hooks.length ? h("div", { class: "grid-cards" }, hooks.map(hookCard))
        : S.countsFailed ? null : empty("hook", "No tools connected yet", "Create a hook, paste its URL into any tool that can send a webhook (or send a sample), and watch the first event arrive live.",
          h("button", { class: "btn primary", type: "button", onclick: () => openWizard() }, icon("plus"), "Connect your first tool"))));
  },
};
const DECOY_RULE = "Any request to this URL opens a critical case. It stores no event and runs no workflow. Never give it to a real tool.";
function hookDecoyCard(x) {
  return h("article", { class: "card stack", style: "gap:12px", "data-decoy": x.id },
    h("div", { class: "row", style: "flex-wrap:nowrap" }, h("span", { class: "dot", style: "width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:var(--warn-bg);color:var(--warn);flex:none" }, icon("shield")),
      h("div", { style: "flex:1;min-width:0" }, h("a", { href: "#/hooks/" + x.id, style: "font-weight:700;color:inherit;text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, x.name), h("span", { class: "mono muted", style: "font-size:12px" }, x.id))),
    h("div", null, h("span", { class: "b warn" }, "Decoy")),
    h("p", { class: "muted", style: "margin:0;font-size:13px" }, DECOY_RULE),
    h("div", { class: "row", style: "gap:6px" },
      h("button", { class: "btn sm", type: "button", onclick: () => copyText(hookUrl(x.id), "Decoy URL copied") }, icon("copy"), "Copy URL"),
      h("a", { class: "btn sm ghost", href: "#/hooks/" + x.id }, "Details", icon("arrow"))));
}
function decoyDetail(x) {
  return h("div", null,
    pageHead(x.name, "A decoy listening at " + hookUrl(x.id)),
    h("div", { class: "board stack" }, h("section", { class: "card flat stack", "data-testid": "decoy-detail" },
      h("div", null, h("span", { class: "b warn" }, "Decoy")),
      h("p", { style: "margin:0" }, DECOY_RULE + " The caller is answered as if the URL did not exist."),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "URL to plant where only an intruder would look"), copyBlock(hookUrl(x.id), "Copy URL")),
      h("p", { class: "muted", style: "margin:0;font-size:13px" }, "It stays armed: pausing does not apply to a decoy, and this console cannot turn it back into an ordinary hook. Repeated calls are throttled, so a flood does not open a case for each one."),
      h("a", { class: "btn", href: "#/cases", style: "align-self:flex-start" }, icon("case"), "Open cases"))));
}
function newDecoy() {
  const name = h("input", { class: "input", id: "decoy-hook-name", maxlength: "80", placeholder: "legacy-siem-forwarder", autocomplete: "off" });
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad)" });
  let close;
  const create = async (e) => {
    e.preventDefault();
    const n = name.value.trim();
    if (!n) { err.textContent = "Give it a name an intruder would find believable."; return; }
    e.submitter && (e.submitter.disabled = true);
    try {
      const r = await api("POST", "/api/hooks", { name: n, auth: "none", canary: true });
      await refreshCounts(); close(); toast("Decoy armed", "Any call to it now opens a critical case.", "ok", "shield"); go("hooks", r.id);
    } catch (x) { e.submitter && (e.submitter.disabled = false); err.textContent = x.message; }
  };
  close = modal("Add a decoy URL", h("form", { class: "stack", onsubmit: create },
    h("p", { class: "muted", style: "margin:0" }, DECOY_RULE + " It cannot be turned back into an ordinary hook here."),
    h("div", { class: "field" }, h("label", { for: "decoy-hook-name" }, "Name"), name, h("span", { class: "hint" }, "Everyone who can see the hook list sees this name; only admins see that it is a decoy.")),
    err, h("button", { class: "btn primary", type: "submit", style: "align-self:flex-start" }, icon("shield"), "Arm the decoy")));
}
function hookCard(x) {
  if (x.canary) return hookDecoyCard(x);
  const fields = shapeFields(x).length;
  return h("article", { class: "card stack", style: "gap:12px" },
    h("div", { class: "row", style: "flex-wrap:nowrap" }, h("span", { class: "dot", style: "width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:var(--info-bg);color:var(--info);flex:none" }, icon("hook")),
      h("div", { style: "flex:1;min-width:0" }, h("a", { href: "#/hooks/" + x.id, style: "font-weight:700;color:inherit;text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, x.name), h("span", { class: "mono muted", style: "font-size:12px" }, x.id)),
      enableSwitch(x.enabled, `Hook ${x.name} enabled`, async (v) => { await api("PATCH", "/api/hooks/" + x.id, { enabled: v }); toast(v ? "Hook enabled" : "Hook paused", x.name, "ok", "hook"); }, can("hooks.write"))),
    h("div", { class: "row", style: "gap:6px" }, h("span", { class: "b info" }, AUTH_LABEL[x.auth] || x.auth), h("span", { class: "b" }, plural(x.events, "event")), h("span", { class: "b" }, plural(fields, "field") + " learned"), x.refused ? h("span", { class: "b warn", "data-testid": "card-refused", title: "Since the server started. Open Details for the latest reason." }, x.refused.count + " turned away") : null),
    h("div", { class: "row", style: "gap:6px" },
      h("button", { class: "btn sm", type: "button", onclick: () => copyText(hookUrl(x.id), "URL copied") }, icon("copy"), "Copy URL"),
      can("hooks.write") ? h("button", { class: "btn sm", type: "button", onclick: () => sendSample(x) }, icon("bolt"), "Send sample") : null,
      h("a", { class: "btn sm ghost", href: "#/hooks/" + x.id }, "Details", icon("arrow"))));
}
function enableSwitch(on, label, set, allowed = true) {
  const b = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": on ? "true" : "false", "aria-label": label, disabled: !allowed, title: allowed ? null : "Your role cannot change this" });
  b.addEventListener("click", async () => { const v = b.getAttribute("aria-checked") !== "true"; b.setAttribute("aria-checked", String(v)); try { await set(v); } catch (e) { b.setAttribute("aria-checked", String(!v)); if (!e.quiet) fail(e); } });
  return b;
}
async function sendSample(hook, body) {
  const preset = PRESETS.find((p) => p.auth === hook.auth) || PRESETS[0];
  try { const r = await api("POST", `/api/hooks/${hook.id}/test`, { body: body ?? preset.sample }); toast("Sample sent", r.runs && r.runs.length ? `Started ${plural(r.runs.length, "run")}.` : "Stored. No workflow listens to this hook yet.", "ok", "bolt"); return r; }
  catch (e) { fail(e); }
}

async function hookDetail(id) {
  const x = S.hooks.find((k) => k.id === id);
  if (!x) return h("div", { class: "board" }, S.countsFailed ? notLoaded("This hook") : empty("hook", "Hook not found", "It may have been removed.", h("a", { class: "btn", href: "#/hooks" }, "All hooks")));
  if (x.canary) return decoyDetail(x);
  watchHookPage(x);
  const events = await api("GET", "/api/events?hook=" + encodeURIComponent(id) + "&limit=20");
  setFlag("fields");
  const fields = shapeFields(x);
  const wfs = S.workflows.filter((w) => w.workflow.trigger.hook === id || w.workflow.trigger.hook === "*");
  return h("div", null,
    pageHead(x.name, "Listening at " + hookUrl(x.id),
      can("hooks.write") ? h("button", { class: "btn", type: "button", onclick: () => sendSample(x) }, icon("bolt"), "Send sample") : null,
      !can("workflows.write") ? null : h("button", { class: "btn primary", type: "button", onclick: () => { S.draft = starterWorkflow("case", x); go("workflows", "new"); } }, icon("wf"), "Automate this hook")),
    h("div", { class: "board stack" },
      refusedNotice(x, events.length ? events[0].received_at : 0),
      h("div", { class: "grid2" },
        h("section", { class: "card flat stack" }, h("h2", null, "Connection"),
          h("div", { class: "field" }, h("span", { class: "lbl" }, "URL"), copyBlock(hookUrl(x.id), "Copy URL")),
          h("div", { class: "row" }, h("span", { class: "b info" }, AUTH_LABEL[x.auth]), h("span", { class: "b" }, `${x.rate_per_min}/min`), h("span", { class: "b" }, `max ${Math.round(x.max_body / 1024)} KB`), x.idempotency_path ? h("span", { class: "b" }, "dedup on " + x.idempotency_path) : null,
            h("span", { style: "margin-left:auto" }, enableSwitch(x.enabled, "Hook enabled", async (v) => { await api("PATCH", "/api/hooks/" + x.id, { enabled: v }); }, can("hooks.write")))),
          x.auth !== "none" && can("hooks.write") ? h("div", { class: "row" }, h("button", { class: "btn sm danger", type: "button", onclick: () => rotateDialog(x) }, icon("key"), "Rotate secret and get a signed command"), h("span", { class: "muted", style: "font-size:12.5px" }, "Secrets are shown once, at creation or rotation.")) : null,
          heldSecretBox(id),
          Array.isArray(x.redact_paths) ? redactEditor(x, fields) : null,
          x.auth === "none" || x.auth === "bearer" ? formHookEditor(x) : null),
        h("section", { class: "card flat stack" }, h("h2", null, "Learned fields"),
          fields.length ? h("div", { class: "picker", style: "max-height:300px" }, fields.map((f) => h("button", { type: "button", title: "Copy {{ " + f.path + " }}", onclick: () => copyText("{{ " + f.path + " }}", "Field copied") }, h("span", null, f.path.replace(/^event\.body\./, "")), h("span", { class: "ty" }, f.types.join(" | ")))))
            : h("p", { class: "muted", style: "margin:0" }, "No fields yet. The first JSON event teaches SANTO its shape; workflows then pick fields from this list."))),
      draftsCard(x),
      h("section", { class: "card flat" }, h("div", { class: "card-head" }, h("h2", { class: "grow" }, "Recent events"), h("a", { class: "btn sm ghost", href: "#/events" }, "All events", icon("arrow"))),
        events.length ? eventTable(events) : h("p", { class: "muted" }, x.refused ? "No event is stored. Requests did reach this hook and were turned away; the note at the top says why the latest one was." : "Nothing received yet.")),
      h("section", { class: "card flat" }, h("h2", { style: "margin-bottom:8px" }, "Workflows listening"),
        wfs.length ? h("div", { class: "list" }, wfs.map((w) => h("a", { class: "li", href: "#/workflows/" + w.id }, h("span", { class: "dot", style: "--c:var(--c-teal)" }, icon("wf")), h("span", null, h("div", { class: "ttl" }, w.name), h("div", { class: "sub" }, plural(w.workflow.steps.length, "step"))), w.enabled ? h("span", { class: "b ok" }, "On") : h("span", { class: "b" }, "Paused"))))
          : h("p", { class: "muted", style: "margin:0" }, "No workflow listens to this hook yet. Events are still stored and their shape is learned."))));
}

// ---------- first-run wizard: create hook -> signed curl -> watch it arrive -> first workflow ----------
function openWizard() {
  if (!S.token) return;
  if (!can("hooks.write")) return toast("Not available for your role", "Connecting a tool needs the hooks.write permission (admin).", "warn", "shield");
  const t0 = Date.now();
  let step = 0, preset = PRESETS[0], hook = null, secret = null, gotEvent = null, close, unsub = null;
  const ind = h("div", { class: "steps-ind", "aria-hidden": "true" }, h("i"), h("i"), h("i"));
  const status = h("p", { class: "sr", role: "status", "aria-live": "polite" });
  // a refusal is not always an audit row, so the waiting step asks for it; the slot changes alone, the commands stay put
  const turned = h("div", { role: "status" });
  let watch = null, shown = "";
  const lookForRefusals = async () => {
    if (step !== 1 || !hook || gotEvent) return;
    let found;
    try { found = (await api("GET", "/api/hooks")).find((k) => k.id === hook.id); } catch { return; }
    const r = found && found.refused, mark = r ? r.count + " " + r.reason : "";
    if (gotEvent || mark === shown) return;
    shown = mark;
    add((turned.replaceChildren(), turned), [r ? refusedNotice(found) : null]);
  };
  const body = h("div", { class: "stack" });
  const setStep = (n) => { step = n; [...ind.children].forEach((x, i) => x.classList.toggle("on", i <= n)); status.textContent = `Step ${n + 1} of 3`; draw(); };

  const nameIn = h("input", { class: "input", id: "wz-name", value: preset.name, maxlength: "80" });
  const draw = async () => {
    if (step === 0) {
      body.replaceChildren(
        h("p", { class: "muted", style: "margin:0" }, "SANTO listens on one universal endpoint. Pick what is sending; you can connect anything that can make an HTTP request."),
        h("div", { class: "field" }, h("span", { class: "lbl", id: "wz-src" }, "What are you connecting?"),
          h("div", { class: "chips", role: "group", "aria-labelledby": "wz-src" }, PRESETS.map((p) => h("button", { type: "button", class: "chip", "aria-pressed": p === preset ? "true" : "false", onclick: () => { if (nameIn.value === preset.name) nameIn.value = p.name; preset = p; draw(); } }, p.label))),
          h("span", { class: "hint" }, "Authentication: " + AUTH_LABEL[preset.auth] + ". Unsigned or replayed requests are refused and nothing is stored.")),
        h("div", { class: "field" }, h("label", { for: "wz-name" }, "Name"), nameIn),
        h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn primary", type: "button", id: "wz-create", onclick: create }, "Create hook", icon("arrow"))));
    } else if (step === 1) {
      const sample = JSON.stringify(preset.sample);
      const sn = await senderSnippets(hook, secret, sample);
      add((body.replaceChildren(), body), [
        h("div", { class: "okline" }, "Hook created. It is listening now."),
        h("div", { class: "field" }, h("span", { class: "lbl" }, "Its URL"), copyBlock(hookUrl(hook.id), "Copy URL")),
        secret ? h("div", { class: "field" }, h("span", { class: "lbl" }, "Its secret (shown once)"), copyBlock(secret, "Copy secret"), h("span", { class: "hint" }, "Sealed with AES-GCM once you close this. Rotate it from the hook page if you lose it.")) : null,
        h("div", { class: "field" }, h("span", { class: "lbl" }, "Send a signed test event"), snippetTabs(sn)),
        gotEvent ? null : turned,
        gotEvent ? arrived() : h("div", { class: "listening", "data-testid": "listening" }, h("span", { class: "radar", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("b")),
          h("div", { style: "flex:1" }, h("b", null, "Waiting for the first event…"), h("div", { class: "muted", style: "font-size:13px" }, "Run the command above, or let SANTO send a sample for you.")),
          h("button", { class: "btn", type: "button", id: "wz-sample", onclick: () => sendSample(hook, preset.sample) }, icon("bolt"), "Send a sample")),
        h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn primary", type: "button", id: "wz-next", disabled: !gotEvent, onclick: () => setStep(2) }, "Automate it", icon("arrow")))]);
    } else {
      const fields = shapeFields(hook);
      const choices = [
        ["case", "Open a case for every event", "The simplest useful automation: every alert becomes a tracked case.", "case"],
        ["triage", "AI triage, then a human decides", "AI summarizes and scores it (as untrusted data), you approve, a case opens.", "ai"],
        ["log", "Just record it", "Log a line per event while you explore the data.", "log"],
      ];
      let pick = "triage";
      const grid = h("div", { class: "typegrid", role: "radiogroup", "aria-label": "Starter workflow" });
      const drawGrid = () => grid.replaceChildren(...choices.map(([k, t, d, ic]) => h("button", { type: "button", role: "radio", "aria-checked": pick === k ? "true" : "false", class: "typecard t-" + (k === "triage" ? "ai" : k), style: pick === k ? "border-color:var(--c);box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 18%,transparent)" : null, onclick: () => { pick = k; drawGrid(); } }, h("span", { class: "ico" }, icon(ic)), h("b", null, t), h("small", null, d))));
      drawGrid();
      body.replaceChildren(
        h("p", { class: "muted", style: "margin:0" }, `SANTO learned ${plural(fields.length, "field")} from that event. Pick a starting point; you can change every step in the builder.`),
        grid,
        h("div", { class: "row", style: "justify-content:flex-end" },
          h("button", { class: "btn", type: "button", onclick: () => { S.draft = starterWorkflow(pick, hook); close(); go("workflows", "new"); } }, "Customize first"),
          h("button", { class: "btn primary", type: "button", id: "wz-finish", onclick: async () => {
            const wf = starterWorkflow(pick, hook);
            try { await api("POST", "/api/workflows", wf); } catch (e) { return fail(e); }
            await refreshCounts();
            const secs = Math.round((Date.now() - t0) / 1000);
            body.replaceChildren(h("div", { class: "empty", style: "padding:10px" }, h("div", { class: "art", style: "--c:var(--ok)" }, icon("check")), h("h3", { "data-testid": "wizard-done" }, "Your first automation is live"),
              h("p", null, `Set up in ${Math.floor(secs / 60)}m ${secs % 60}s. Every new event on "${hook.name}" now runs "${wf.name}".`),
              h("div", { class: "row", style: "justify-content:center" },
                h("button", { class: "btn", type: "button", onclick: () => { close(); go("workflows", wf.id); } }, "Open in builder"),
                h("button", { class: "btn primary", type: "button", onclick: async () => { await sendSample(hook, preset.sample); close(); go("runs"); } }, icon("bolt"), "Send an event and watch it run"))));
            status.textContent = "Your first automation is live";
          } }, "Create workflow", icon("check"))));
    }
  };
  const arrived = () => h("div", { class: "stack", "data-testid": "arrived" }, h("div", { class: "okline" }, "Event received and verified. Stored immutably as " + gotEvent.id + "."),
    h("pre", { class: "code", style: "max-height:180px" }, pretty(gotEvent.body)),
    h("button", { class: "btn sm", type: "button", style: "align-self:flex-start", "data-testid": "wz-answer", onclick: () => openEvent(gotEvent.id) }, icon("shield"), "Read the answer, nothing to build"));
  async function create() {
    const btn = $("#wz-create"); if (btn) btn.disabled = true;
    try {
      const r = await api("POST", "/api/hooks", { name: nameIn.value.trim() || preset.name, auth: preset.auth });
      secret = r.secret || null;
      await refreshCounts();
      hook = S.hooks.find((k) => k.id === r.id) || { id: r.id, name: nameIn.value, auth: preset.auth, shape: {} };
      unsub = async (e) => {
        if (e.action !== "event.received" || !hook || e.data.hook !== hook.id || gotEvent) return;
        try { gotEvent = await api("GET", "/api/events/" + e.data.event); } catch { gotEvent = { id: e.data.event, body: "" }; }
        await refreshCounts(); hook = S.hooks.find((k) => k.id === hook.id) || hook;
        toast("First event arrived", "Verified, stored and learned.", "ok", "event");
        if (step === 1) draw();
      };
      liveSubs.add(unsub);
      setStep(1);
      watch = setInterval(lookForRefusals, 3000);
    } catch (e) { fail(e); if (btn) btn.disabled = false; }
  }
  const m = h("div", { class: "modal" },
    h("div", { class: "modal-h" }, h("h2", null, "Connect a tool"), h("button", { class: "btn ghost icon", type: "button", "aria-label": "Close", onclick: () => close() }, icon("x"))),
    ind, status, h("div", { class: "modal-b", style: "padding-top:16px" }, body));
  close = openOverlay(m, { label: "Connect a tool", onClose: () => { if (unsub) liveSubs.delete(unsub); clearInterval(watch); render(true); } });
  setStep(0);
}

// Fields blanked to "[redacted]" BEFORE the raw event is stored (passwords, card numbers): they never reach the database,
// a workflow, the AI or an export. "*" matches every array item or key. Sensitive-looking learned fields are suggested.
const SENSITIVE = /pass(word)?|secret|token|api_?key|ssn|card|cvv|pan\b|iban|private/i;
function redactEditor(x, fields) {
  const w = can("hooks.write");
  const paths = [...x.redact_paths];
  const save = async (next, msg) => { try { await api("PATCH", "/api/hooks/" + x.id, { redact_paths: next }); toast(msg, "Applies to events received from now on.", "ok", "shield"); render(true); } catch (e) { fail(e); } };
  const inp = h("input", { class: "input mono", id: "rd-path", placeholder: "user.password or cards.*.number", maxlength: "200" });
  const toPath = (p) => p.replace(/^event\.body\./, "").replace(/\[\d+\]/g, ".*");
  const sugg = [...new Set(fields.map((f) => toPath(f.path)).filter((p) => SENSITIVE.test(p.split(".").pop()) && !paths.includes(p)))].slice(0, 6);
  return h("div", { class: "stack", style: "gap:8px;border-top:1px solid var(--line);padding-top:12px", "data-testid": "redact" },
    h("b", { style: "font-size:13.5px" }, icon("shield"), " Redact before storage"),
    paths.length ? h("div", { class: "chips" }, paths.map((p, i) => h("span", { class: "b" }, h("span", { class: "mono" }, p),
      w ? h("button", { class: "btn sm ghost icon", type: "button", "aria-label": "Stop redacting " + p, style: "min-height:0;padding:0 2px", onclick: () => save(paths.filter((_, j) => j !== i), "Redaction removed") }, icon("x")) : null)))
      : h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Nothing is redacted: every field is stored as received."),
    sugg.length && w ? h("div", { class: "row", style: "gap:6px" }, h("span", { class: "muted", style: "font-size:12.5px" }, "Looks sensitive:"), sugg.map((p) => h("button", { class: "chip", type: "button", style: "font-size:12px", onclick: () => save([...paths, p], "Now redacting " + p) }, icon("plus"), p))) : null,
    w ? h("form", { class: "row", style: "flex-wrap:nowrap", "data-keep": "redact-add:" + x.id, "data-sig": JSON.stringify(paths), onsubmit: (e) => { e.preventDefault(); const p = inp.value.trim(); if (p && !paths.includes(p)) save([...paths, p], "Now redacting " + p); } },
      h("label", { class: "sr-only", for: "rd-path" }, "Field path to redact"), inp, h("button", { class: "btn sm", type: "submit" }, "Redact")) : null,
    h("span", { class: "hint" }, "Earlier events keep their original content: raw events are immutable."));
}

// ---------- form schemas ----------
// Both form editors show less than a schema can say (titles, length limits, formats, a hook's choice lists). Saving must
// never drop what the editor cannot show: a row keeps its original definition (r.def) while its type stays the same.
const formKind = (p) => (p.type === "integer" ? "number" : p.type || "string");
function builderField(r) {
  const def = r.def;
  if (r.t !== "enum") return def && !Array.isArray(def.enum) && formKind(def) === r.t ? def : { type: r.t };
  const was = def && Array.isArray(def.enum) ? def : null;
  if (was && r.opts === was.enum.join(", ")) return was; // untouched: keeps numbers, and choices that contain commas
  return { ...(was || {}), type: "string", enum: r.opts.split(",").map((x) => x.trim()).filter(Boolean) };
}
const hookField = (r) => (r.def && formKind(r.def) === r.t ? r.def : { type: r.t, ...(r.t === "string" ? { maxLength: 1000 } : {}) });
const formSchema = (prior, rows, field) => ({ ...(prior || {}), type: "object", properties: Object.fromEntries(rows.map((r) => [r.k, field(r)])), required: rows.filter((r) => r.req).map((r) => r.k) });

// A public form page (/form/<hook>) that starts runs: title, description and typed fields, no JSON. Only for hooks with auth
// none (anyone) or bearer (the key travels in the link's fragment). The page text is rendered as text by the server.
function formHookEditor(x) {
  const w = can("hooks.write");
  const cur = x.form && x.form.schema ? x.form : null; // the server returns the parsed form (or null)
  const rows = cur ? Object.entries(cur.schema.properties || {}).map(([k, p]) => ({ k, def: p, t: p.type === "boolean" ? "boolean" : p.type === "number" || p.type === "integer" ? "number" : "string", req: (cur.schema.required || []).includes(k) })) : [{ k: "email", t: "string", req: true }];
  const title = h("input", { class: "input", id: "hf-title", value: cur ? cur.title : "", maxlength: "200", placeholder: "Report a suspicious email" });
  const desc = h("textarea", { class: "input", id: "hf-desc", maxlength: "4000", "aria-label": "Form description" }); desc.value = cur ? cur.description || "" : "";
  const box = h("div", { class: "stack", style: "gap:6px" });
  const draw = () => box.replaceChildren(...rows.map((r, i) => h("div", { class: "row", style: r.def && Array.isArray(r.def.enum) ? "gap:6px" : "flex-wrap:nowrap;gap:6px" },
    h("input", { class: "input mono", "aria-label": "Field name " + (i + 1), value: r.k, pattern: "[A-Za-z_][A-Za-z0-9_]{0,39}", maxlength: "40", oninput: (e) => { r.k = e.target.value.trim(); } }),
    h("select", { class: "input", style: "width:auto", "aria-label": "Type of field " + (i + 1), onchange: (e) => { r.t = e.target.value; } }, [["string", "Text"], ["number", "Number"], ["boolean", "Yes / no"]].map(([v, l]) => h("option", { value: v, selected: v === r.t ? "" : null }, l))),
    h("label", { class: "chip", style: "cursor:pointer" }, h("input", { type: "checkbox", checked: r.req, onchange: (e) => { r.req = e.target.checked; } }), "Required"),
    h("button", { class: "btn sm ghost icon", type: "button", "aria-label": "Remove field " + (i + 1), onclick: () => { rows.splice(i, 1); draw(); } }, icon("x")),
    r.def && Array.isArray(r.def.enum) ? h("span", { class: "hint", style: "flex-basis:100%" }, "Limited to: " + r.def.enum.join(", ") + " (kept while the type stays the same)") : null)));
  draw();
  const save = async () => {
    const names = rows.map((r) => r.k).filter(Boolean);
    if (!title.value.trim() || !names.length || new Set(names).size !== names.length) return toast("Check the form", "Give it a title and at least one field, each with its own name.", "warn", "alert");
    try { await api("PATCH", "/api/hooks/" + x.id, { form: { title: title.value.trim(), description: desc.value, schema: formSchema(cur && cur.schema, rows.filter((r) => r.k), hookField) } }); toast("Form saved", "Your form page is live. Copy its link from this card.", "ok", "check"); render(true); } catch (e) { fail(e); }
  };
  const link = ingressBase().replace(/[/]+$/, "") + "/form/" + x.id;
  return h("div", { class: "stack", style: "gap:8px;border-top:1px solid var(--line);padding-top:12px", "data-testid": "hook-form", "data-keep": "hook-form:" + x.id, "data-sig": JSON.stringify([cur, x.auth, w, link]) },
    h("b", { style: "font-size:13.5px" }, icon("hook"), " Public form page"),
    cur ? h("div", { class: "field" }, h("span", { class: "lbl" }, "Form link" + (x.auth === "bearer" ? " (append #k=<your key> for a bearer hook)" : "")), copyBlock(link, "Copy form link")) : h("p", { class: "muted", style: "margin:0;font-size:13px" }, "Let people who are not console users start a run by filling in a small form. Off until you save one."),
    w ? h("div", { class: "stack", style: "gap:8px" },
      h("div", { class: "field" }, h("label", { for: "hf-title" }, "Form title"), title),
      h("div", { class: "field" }, h("label", { for: "hf-desc" }, "Description"), desc),
      h("div", { class: "field" }, h("span", { class: "lbl" }, "Fields"), box, h("button", { class: "btn sm", type: "button", style: "align-self:flex-start", onclick: () => { rows.push({ k: "", t: "string", req: false }); draw(); } }, icon("plus"), "Add a field")),
      h("div", { class: "row" }, h("button", { class: "btn", type: "button", id: "hf-save", onclick: save }, "Save form"),
        cur ? h("button", { class: "btn danger", type: "button", onclick: async () => {
          // paused or on is read now: this card is kept through redraws, so what it was built with can be old
          const now = await api("GET", "/api/hooks").then((all) => all.find((y) => y.id === x.id), () => null);
          if (!(await confirmDialog("Turn the form off?", formOffWords(x.auth, !!(now || x).enabled), "Turn off", true))) return; try { await api("PATCH", "/api/hooks/" + x.id, { form: null }); render(true); } catch (e) { fail(e); } } }, "Turn form off") : null)) : null);
}
