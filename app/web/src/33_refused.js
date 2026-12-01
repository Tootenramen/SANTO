// ===== What a hook turned away: a tool that is refused must not look like a tool that never sent =====
// `hook.refused` is {count, first_at, last_at, status, reason}: counted since the server started, only the latest reason
// kept, and anyone who can reach the hook's address can add to it. The words must claim no more than that.

const SIGN_HEADER = {
  bearer: "an Authorization: Bearer header with this hook's secret",
  santo: "the x-santo-signature header (stripe-signature is accepted too)",
  github: "the x-hub-signature-256 header",
  slack: "the x-slack-signature and x-slack-request-timestamp headers",
};
function refusalWords(hook) {
  const r = hook.refused;
  const needs = SIGN_HEADER[hook.auth] || "this hook's authentication header";
  const words = {
    "missing-header": ["It carried no authentication header this hook checks.", `Set the tool to send ${needs}.`],
    "bad-bearer": ["Its Authorization header did not carry this hook's token.", `Set the tool to send ${needs}. A lost secret can only be replaced: rotate it on the hook's page.`],
    "bad-signature": ["Its signature did not match.", "Check that the tool holds this hook's current secret, and that nothing between it and SANTO rewrites the body after it is signed."],
    "missing-signature": ["Its signature was missing, or not in the form this hook reads.", `The tool has to send ${needs}.`],
    "stale-timestamp": ["Its signed time was more than 5 minutes away from this server's clock.", "Check the clock on the sender and on this server. A copied test command also stops working after 5 minutes."],
    "too-large": [`Its body was larger than this hook accepts (${Math.round((hook.max_body || 0) / 1024)} KB).`, "Send a smaller body, or set the tool to send fewer items at a time."],
    "hook-disabled": ["The hook was paused.", hook.enabled ? "It is on now." : "Turn the hook on to accept requests again."],
    "busy": ["The queue of waiting runs was full.", "The sender was told to try again."],
    "rate-limited": [`It went over this hook's limit of ${hook.rate_per_min} requests a minute.`, "The sender was told to try again."],
    "too-many-failures": ["Its address had too many failed requests within a minute, so it was slowed down.", "A request that passes authentication is still accepted. Fix what is failing, then wait a minute."],
    "not-the-form": ["Its body did not fit this hook's form.", "A hook with a form accepts only the form's own fields."],
  };
  const w = Object.hasOwn(words, r.reason) ? words[r.reason] : [`Reason given by the server: ${r.reason}.`, ""];
  return { what: w[0], fix: w[1] };
}
// A paused hook and a body that is too large leave no audit row, so nothing would redraw the hook's page for them: while a
// person is on it, it asks. A redraw keeps what they are typing there (keepStanding).
const refusalMark = (hook) => (hook && hook.refused ? `${hook.refused.count} ${hook.refused.reason}` : "");
let refusalWatch = null;
function watchHookPage(hook) {
  clearInterval(refusalWatch);
  const seen = refusalMark(hook);
  const timer = (refusalWatch = setInterval(async () => {
    if (!S.token || S.route.name !== "hooks" || S.route.arg !== hook.id) return clearInterval(timer);
    if (document.hidden || overlayStack.length) return;
    let now;
    try { now = (await api("GET", "/api/hooks")).find((k) => k.id === hook.id); } catch { return; }
    if (timer === refusalWatch && now && refusalMark(now) !== seen && !overlayStack.length) render(true);
  }, 5000));
}
const refusedHead = (r) => `${plural(r.count, "request")} turned away since the server started`;
// lastStoredAt is the newest stored event's time (0 when there is none); with one after the refusal, it is history
function refusedNotice(hook, lastStoredAt = 0) {
  const r = hook && hook.refused;
  if (!r) return null;
  const old = lastStoredAt > r.last_at;
  const w = refusalWords(hook);
  return h("div", { class: old ? "stack" : "warnline", style: old ? "gap:4px;font-size:13px" : "align-items:flex-start", "data-testid": "refused" },
    old ? null : icon("shield"),
    h("div", { class: "stack", style: "gap:4px;flex:1;min-width:0" },
      h("b", null, refusedHead(r)),
      h("span", null, `The latest, ${ago(r.last_at)}, was answered ${r.status}. ${w.what}${w.fix ? " " + w.fix : ""}`),
      old ? h("span", null, "An event has been stored since then.") : null,
      h("span", { class: old ? "muted" : null, style: "font-size:12px" }, "Only the latest reason is kept. Anyone who can reach this address can add to the count, so it may not all be your tool.")));
}
