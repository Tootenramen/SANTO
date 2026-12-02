// ===== core: DOM, icons, API, live feed, toasts, overlays, router =====
// SECURITY: every value from the server (event payloads, AI output, names) is rendered through text nodes. There is
// no innerHTML anywhere in this console; `h()` only creates elements and text nodes, and icons are built from the
// static path table below with createElementNS.

const $ = (s, root = document) => root.querySelector(s);
const SVGNS = "http://www.w3.org/2000/svg";

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "style") e.style.cssText = v; // CSSOM: allowed by the strict CSP, unlike a style attribute
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else if (k === "checked") e.checked = !!v;
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  if (tag === "pre" && !e.hasAttribute("tabindex")) e.tabIndex = 0; // scrollable payloads must be keyboard-reachable
  add(e, kids);
  return e;
}
// Characters that change what a reader SEES without being visible: bidirectional overrides and isolates (an address can
// be drawn reversed) and line breaks that are not "\n" (event or model text could draw a fake "Evidence:" line on an
// approval). So are characters drawn as nothing at all, which let a role of "ad<zero width space>min" read as "admin" on a
// card. Every string on screen goes through add(), so they are shown as what they are. Only the display changes.
// built from code points so the source holds no invisible characters and no escapes that a tool could expand
const span = (from, to) => String.fromCharCode(from) + "-" + String.fromCharCode(to);
const HIDDEN_CHARS = new RegExp("[" + span(0x202a, 0x202e) + span(0x2066, 0x2069) + span(0x2028, 0x2029) + "]|" + String.fromCharCode(13) + "(?!" + String.fromCharCode(10) + ")", "g");
const codeName = (c) => "[U+" + c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0") + "]";
// A few are written out one by one. A longer run is counted, so a sender cannot make a line eight times longer.
const writtenOut = (run) => { const all = [...run]; return all.length > 8 ? `[${all.length} characters that cannot be seen]` : all.map(codeName).join(""); };
// soft hyphen, Arabic letter mark, Mongolian vowel separator, zero width space, direction marks, word joiner and the
// invisible operators, byte order mark
const UNSEEN_CHARS = new RegExp("[\\u00AD\\u061C\\u180E\\u200B\\u200E\\u200F\\u2060-\\u2064\\uFEFF]+", "g");
// The two joiners and the variation selectors are real text inside emoji and several scripts. One or two of them are left
// alone away from Latin letters and digits. A selector changes the character before it, so only that side counts; a joiner
// links both. The one selector that belongs after a digit is a keycap's.
// A sender picks this text: whole runs are taken once and their neighbours looked at. A pattern that looked ahead from
// every position inside a run took 29 s on 100,000 joiners. At most 4096 a match: with no limit, a few million in a row
// overflow the pattern's stack and the page is not drawn.
const PART_RUNS = new RegExp("[\\u200C\\u200D\\uFE00-\\uFE0F\\u{E0100}-\\u{E01EF}]{1,4096}", "gu");
const HAS_JOINER = new RegExp("[\\u200C\\u200D]");
const KEYCAP = String.fromCharCode(0x20e3), EMOJI_STYLE = String.fromCharCode(0xfe0f);
const LATIN_OR_DIGIT = /[A-Za-z0-9]/;
function partRun(run, at, all) {
  const after = all.charAt(at + run.length);
  if (run === EMOJI_STYLE && after === KEYCAP) return run;
  const beside = LATIN_OR_DIGIT.test(all.charAt(at - 1)) || (HAS_JOINER.test(run) && LATIN_OR_DIGIT.test(after));
  return !beside && [...run].length <= 2 ? run : writtenOut(run);
}
// Tag characters spell invisible ASCII. Their one common use is a subdivision flag: a black flag, a few tags, an end tag.
const TAG_CHARS = new RegExp("(\\u{1F3F4}[\\u{E0030}-\\u{E0039}\\u{E0061}-\\u{E007A}]{3,6}\\u{E007F})|[\\u{E0000}-\\u{E007F}]", "gu");
const shown = (s) => String(s).replace(HIDDEN_CHARS, codeName).replace(UNSEEN_CHARS, writtenOut)
  .replace(PART_RUNS, partRun).replace(TAG_CHARS, (c, flag) => flag || codeName(c));

function add(e, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === undefined || k === null || k === false) continue;
    e.append(k instanceof Node ? k : document.createTextNode(shown(k)));
  }
  return e;
}

const ICONS = {
  logo: "M12 2l7 6-2 10-5 4-6-5-2-9zM12 2l-1 8 8-2M11 10l-7-2M11 10l1 12M11 10l6 8",
  home: "M3 11 12 4l9 7M5 10v10h14V10",
  hook: "M12 3v6M7 9a5 5 0 1 0 10 0M12 14v7M8 21h8",
  wf: "M5 4h5v5H5zM14 15h5v5h-5zM7.5 9v3a3 3 0 0 0 3 3H14",
  run: "M6 4l13 8-13 8z",
  approve: "M9 12l2 2 4-4M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z",
  case: "M4 7h16v12H4zM9 7V5h6v2M4 12h16",
  event: "M4 6h16M4 12h10M4 18h7M17 15l3 3-3 3",
  library: "M4 4h4v16H4zM10 4h4v16h-4zM16 5l4 1-3 14-4-1z",
  learn: "M3 8l9-4 9 4-9 4zM7 10v5c3 2 7 2 10 0v-5",
  audit: "M12 3v4M12 17v4M5 12H3M21 12h-2M7 7l9 10M17 7l-9 10",
  chain: "M9 15l6-6M8 11l-2 2a3 3 0 0 0 4 4l2-2M16 13l2-2a3 3 0 0 0-4-4l-2 2",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1-1-3-2 .2-1.3-1.3.2-2-3-1-1 2h-1.8l-1-2-3 1 .2 2L6 7.2 4 7 3 10l2 1v2l-2 1 1 3 2-.2 1.3 1.3-.2 2 3 1 1-2h1.8l1 2 3-1-.2-2 1.3-1.3 2 .2 1-3-2-1z",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  plus: "M12 5v14M5 12h14",
  x: "M6 6l12 12M18 6 6 18",
  check: "M5 12l5 5L20 7",
  alert: "M12 4 2 20h20zM12 10v4M12 17v.5",
  ai: "M12 3l1.8 4.6L18 9l-4.2 1.6L12 15l-1.8-4.4L6 9l4.2-1.4zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z",
  set: "M4 7h10M4 12h16M4 17h7M17 4v6M14 7h6",
  http: "M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z",
  log: "M6 4h9l3 3v13H6zM9 11h6M9 15h6",
  copy: "M8 8h11v12H8zM5 16V4h11",
  trash: "M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  moon: "M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5",
  menu: "M4 6h16M4 12h16M4 18h16",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  replay: "M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4",
  shield: "M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z",
  key: "M15 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 11l-8 8M6 16l2 2M8 14l2 2",
  skip: "M6 6l8 6-8 6zM17 6v12",
  wait: "M7 4h10M7 20h10M8 4c0 5 8 5 8 8s-8 3-8 8M16 4c0 5-8 5-8 8",
  arrow: "M5 12h14M13 6l6 6-6 6",
  dot: "M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  people: "M9 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM2 21c0-3.5 3-6 7-6s7 2.5 7 6M16 4.5a3.5 3.5 0 0 1 0 7M18 15c2.4.6 4 2.6 4 5",
};
function icon(name, cls = "i") {
  const s = document.createElementNS(SVGNS, "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", cls); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
  const p = document.createElementNS(SVGNS, "path"); p.setAttribute("d", ICONS[name] || ICONS.dot); s.append(p);
  return s;
}

// ---------- formatting ----------
const fmtTime = (t) => (t ? new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
function ago(t) {
  if (!t) return "";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return "just now"; if (s < 60) return s + "s ago";
  const m = Math.round(s / 60); if (m < 60) return m + "m ago";
  const hr = Math.round(m / 60); if (hr < 48) return hr + "h ago";
  return Math.round(hr / 24) + "d ago";
}
const dur = (a, b) => { if (!a || !b) return ""; const ms = b - a; return ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s"; };
const short = (id, n = 10) => (id && id.length > n + 4 ? id.slice(0, n) + "…" : id || "");
// Indenting grows with the square of the nesting: 6 KB nested 3,000 deep is 18 MB of text, enough to hang the tab, and a
// sender chooses the nesting. Past this depth the value is shown on one line.
const INDENT_DEPTH = 40;
function nestsDeeper(v, limit) {
  const stack = [[v, 1]];
  while (stack.length) {
    const [x, d] = stack.pop();
    if (!x || typeof x !== "object") continue;
    if (d > limit) return true;
    for (const y of Object.values(x)) stack.push([y, d + 1]);
  }
  return false;
}
const asJson = (v) => { try { return nestsDeeper(v, INDENT_DEPTH) ? `Nested more than ${INDENT_DEPTH} levels deep, so it is not indented:
${JSON.stringify(v)}` : JSON.stringify(v, null, 2); } catch { return "Too deeply nested to show here."; } };
// A whole number past 2^53 does not survive being read as a number: another account's id comes out. True when text (a
// number on its own, or JSON) holds one outside quotes. The server reads what this console sends the plain way, so such
// digits get through only as text.
// One pass by hand: the text can be a sender's, and a pattern that matches a whole quoted string overflows on a long one
// and takes quadratic time on one that never closes.
function roundsAway(text) {
  const s = String(text), next = /["\-0-9]/g, number = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  for (let m = next.exec(s); m; m = next.exec(s)) {
    if (m[0] === '"') {
      let j = m.index + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
      next.lastIndex = j + 1;
      continue;
    }
    number.lastIndex = m.index;
    const n = number.exec(s);
    if (!n) continue; // a "-" with no digit after it
    if (/^-?\d+$/.test(n[0]) && !Number.isSafeInteger(Number(n[0]))) return true;
    next.lastIndex = number.lastIndex;
  }
  return false;
}
// Text that would lose digits if it were parsed is shown as it came.
const pretty = (v) => { if (v === undefined || v === null || v === "") return "—"; if (typeof v !== "string") return asJson(v); if (roundsAway(v)) return v; let parsed; try { parsed = JSON.parse(v); } catch { return v; } return asJson(parsed); };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const STATUS_TONE = { succeeded: "ok", failed: "bad", interrupted: "bad", rejected: "bad", waiting_approval: "warn", running: "info", queued: "", skipped: "", pending: "warn", approved: "ok", open: "warn", closed: "ok" };
const statusBadge = (s) => h("span", { class: "b " + (STATUS_TONE[s] || "") }, String(s || "").replace(/_/g, " "));

// Step types whose output is a model's: untrusted, tainted, never able to act without a later approval.
const isAiStep = (d) => !!d && (d.type === "ai" || d.type === "agent");
// The ids a later step would read model output from, matching how the engine taints: a loop's inner step runs under the
// loop's own id, a parallel branch under the branch's id. Empty means the step holds no model call.
const aiSources = (d) => !d ? [] : isAiStep(d) || (d.type === "foreach" && isAiStep(d.do)) ? [d.id] : d.type === "parallel" ? (d.branches || []).filter(isAiStep).map((b) => b.id) : [];

// What the model said in a finished step, as text for an untrusted block.
function aiReply(s, def, o) {
  if (s.type === "agent") return o.final ? pretty(o.final) : "The agent reached no conclusion (" + (o.stop_reason || o.status || "unknown") + ").";
  if (s.type === "foreach") return pretty(o.items || []);
  if (s.type === "parallel") return "The AI ran inside this parallel step (" + aiSources(def).join(", ") + "). Its reply is not shown here; check the exact requests before deciding.";
  return o.json !== undefined ? pretty(o.json) : o.text || "";
}

// ---------- state ----------
const S = {
  token: null, theme: "light", route: { name: "home", arg: "" },
  hooks: [], workflows: [], approvals: [], lastSeq: 0, feed: [], live: "connecting", auditOk: null, auditCount: 0,
  ingressBase: "", draft: null, me: null, info: null,
};
// The server enforces every permission; the console only hides what the signed-in role cannot use.
const can = (perm) => !S.me || !Array.isArray(S.me.permissions) || S.me.permissions.includes(perm);
const store = {
  get(k, d) { try { const v = localStorage.getItem("hf." + k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("hf." + k, v); } catch { /* storage blocked */ } },
};

// Quiet hours (SANTO-EXP-4): a per-browser preference. While quiet, the console stops popping up live-event toasts
// (failures still show). Nothing is lost: every event is still on the feed and the audit chain.
function quietNow(d = new Date()) {
  if (store.get("quiet.on", "") !== "1") return false;
  const [fh, fm] = store.get("quiet.from", "22:00").split(":").map(Number), [th, tm] = store.get("quiet.to", "07:00").split(":").map(Number);
  const now = d.getHours() * 60 + d.getMinutes(), a = fh * 60 + fm, b = th * 60 + tm;
  return a === b ? false : a < b ? now >= a && now < b : now >= a || now < b;
}

// ---------- API ----------
// A tenant's console is served under /t/<id>/: every request has to stay under it, or it reaches the default install
// (which refuses the tenant's token). The sign-in is kept per tenant for the same reason.
const tenantBase = (pathname) => (/^\/t\/[a-z][a-z0-9-]*(?=\/|$)/.exec(pathname) || [""])[0];
const BASE = tenantBase(typeof location === "undefined" ? "" : location.pathname);
const TOKEN_KEY = "hf-token" + BASE;

class ApiError extends Error { constructor(msg, status, body) { super(msg); this.status = status; this.body = body; } }
async function api(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { authorization: "Bearer " + S.token, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { logout("That token was not accepted."); throw new ApiError("unauthorized", 401, j); }
  if (r.status === 403) throw new ApiError(`Your role (${S.me ? S.me.role : "?"}) cannot do this: it needs ${j.need || "more permissions"}.`, 403, j);
  if (!r.ok) throw new ApiError(j.message || j.error || (j.errors && j.errors.join("; ")) || "HTTP " + r.status, r.status, j);
  if (method !== "GET") S.writes = (S.writes || 0) + 1; // anything kept from an earlier answer is stale after a change made here
  return j;
}

// ---------- toasts ----------
// A burst (fifty runs failing at once) must not cover the screen, and must not push a different alarm off it: a repeat of
// a title and tone already showing joins that one, which counts them and shows the latest. So there are at most as many
// as there are different things to say.
function toast(title, detail, kind = "info", ic = "bolt") {
  const box = $("#toasts"); if (!box) return;
  const c = { ok: "var(--ok)", bad: "var(--bad)", warn: "var(--warn)", info: "var(--accent)" }[kind];
  const key = kind + " " + title;
  let t = [...box.children].find((x) => x.dataset.key === key);
  const times = t ? Number(t.dataset.times) + 1 : 1;
  const body = [h("span", { class: "fi" }, icon(ic)), h("div", null, h("b", null, times > 1 ? `${title} (${times})` : title), detail ? h("span", null, detail) : null)];
  if (t) { clearTimeout(Number(t.dataset.timer)); t.replaceChildren(...body); }
  else { t = h("div", { class: "toast", style: `--c:${c}`, "data-key": key }, body); box.append(t); }
  t.dataset.times = String(times);
  t.dataset.timer = String(setTimeout(() => t.remove(), 5200));
}
const fail = (e) => toast("Something went wrong", e && e.message ? e.message : String(e), "bad", "alert");

async function copyText(text, what = "Copied") {
  try { await navigator.clipboard.writeText(text); toast(what, "It is on your clipboard.", "ok", "copy"); }
  catch { toast("Copy blocked", "Select the text and press Ctrl+C.", "warn", "copy"); }
}
function copyBlock(text, label = "Copy") {
  return h("div", { class: "copy" }, h("pre", { class: "code" }, text), h("button", { class: "btn sm", type: "button", "aria-label": label, onclick: () => copyText(text) }, icon("copy")));
}

// ---------- overlays ----------
let overlayStack = [];
function openOverlay(node, { drawer = false, label = "Dialog", onClose } = {}) {
  const prev = document.activeElement;
  const scrim = h("div", { class: "scrim" + (drawer ? " drawer-scrim" : "") });
  node.setAttribute("role", "dialog"); node.setAttribute("aria-modal", "true"); node.setAttribute("aria-label", label);
  scrim.append(node);
  const close = () => { scrim.remove(); overlayStack = overlayStack.filter((o) => o !== entry); if (onClose) onClose(); if (prev && prev.focus) prev.focus(); };
  const entry = { scrim, close };
  scrim.addEventListener("mousedown", (e) => { if (e.target === scrim) close(); });
  scrim.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); }
    if (e.key === "Tab") { // keep focus inside the dialog
      const f = [...node.querySelectorAll("button,input,select,textarea,a[href],[tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  document.body.append(scrim);
  overlayStack.push(entry);
  // Focus moves in at once: until the timer below picks a control, keys would still go to what is underneath, and an
  // Escape there closes the dialog under this one.
  node.tabIndex = -1; node.focus({ preventScroll: true });
  setTimeout(() => { const f = node.querySelector("[autofocus]") || node.querySelector(".modal-b input, .modal-b select, .modal-b textarea, .modal-b button, input, button"); if (f) f.focus(); }, 30);
  return close;
}
function modal(title, body, { wide = false, sub } = {}) {
  let close;
  const m = h("div", { class: "modal", style: wide ? "width:min(980px,100%)" : null },
    h("div", { class: "modal-h" }, h("h2", null, title), sub || null, h("button", { class: "btn ghost icon", type: "button", "aria-label": "Close", onclick: () => close() }, icon("x"))),
    h("div", { class: "modal-b" }, body));
  close = openOverlay(m, { label: title });
  return close;
}
function drawer(title, body, sub) {
  let close;
  const d = h("div", { class: "drawer" },
    h("div", { class: "modal-h" }, h("h2", null, title), sub || null, h("button", { class: "btn ghost icon", type: "button", "aria-label": "Close", onclick: () => close() }, icon("x"))),
    h("div", { class: "modal-b" }, body));
  close = openOverlay(d, { drawer: true, label: title });
  return close;
}
function confirmDialog(title, text, okLabel = "Confirm", danger = false) {
  return new Promise((resolve) => {
    let done = false, close;
    const finish = (v) => { if (done) return; done = true; resolve(v); close(); };
    const body = h("div", { class: "stack" }, h("p", { style: "margin:0" }, text),
      h("div", { class: "row", style: "justify-content:flex-end" },
        h("button", { class: "btn", type: "button", onclick: () => finish(false) }, "Cancel"),
        h("button", { class: "btn " + (danger ? "danger" : "primary"), type: "button", onclick: () => finish(true) }, okLabel)));
    const m = h("div", { class: "modal", style: "width:min(460px,100%)" }, h("div", { class: "modal-h" }, h("h2", null, title)), h("div", { class: "modal-b" }, body));
    close = openOverlay(m, { label: title, onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

// ---------- empty state ----------
function empty(ic, title, text, ...actions) {
  return h("div", { class: "empty" }, h("div", { class: "art" }, icon(ic)), h("h2", null, title), h("p", null, text), actions.length ? h("div", { class: "row", style: "justify-content:center" }, actions) : null);
}

// ---------- router ----------
const ROUTES = {};
function go(name, arg = "") { const hash = "#/" + name + (arg ? "/" + encodeURIComponent(arg) : ""); if (location.hash !== hash) location.hash = hash; else render(); }
function parseHash() {
  const m = /^#\/([a-z]+)(?:\/(.+))?$/.exec(location.hash);
  return m && ROUTES[m[1]] ? { name: m[1], arg: m[2] ? decodeURIComponent(m[2]) : "" } : { name: "home", arg: "" };
}
// A redraw replaces the page, and live pages redraw whenever anything is recorded. A part marked data-keep, whose
// data-sig (everything it shows from the server) is unchanged, stays the same element: what a person chose, typed or
// unfolded there is still theirs. A part whose signature changed is built anew.
// A fold marked data-fold stays open or shut as the person left it, though what is inside is built anew.
function keepStanding(from, next) {
  const folds = new Map([...from.querySelectorAll("details[data-fold]")].map((x) => [x.dataset.fold, x.open]));
  for (const fresh of next.querySelectorAll("details[data-fold]")) if (folds.has(fresh.dataset.fold)) fresh.open = folds.get(fresh.dataset.fold);
  for (const fresh of next.querySelectorAll("[data-keep]")) {
    const old = [...from.querySelectorAll("[data-keep]")].find((x) => x.dataset.keep === fresh.dataset.keep);
    if (!old || old.dataset.sig !== fresh.dataset.sig) continue;
    fresh.replaceWith(old);
    if (old.takeFrom) old.takeFrom(fresh);
  }
}
let renderSeq = 0;
async function render(soft = false) {
  // no shell yet: the address changed while boot() was still asking the server; it renders the address when it is ready
  if (!S.token || !$("#view")) return;
  S.route = parseHash();
  const r = ROUTES[S.route.name];
  const seq = ++renderSeq;
  document.body.dataset.route = S.route.name;
  document.querySelectorAll(".nav a, .toplinks a").forEach((a) => { if (a.dataset.route === S.route.name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  const view = $("#view");
  try {
    const node = await r.render(S.route.arg, soft);
    if (seq !== renderSeq || !node) return; // a newer render won
    const had = soft ? document.activeElement : null, focusId = had && had.id;
    const sy = window.scrollY;
    if (soft) keepStanding(view, node);
    view.replaceChildren(node);
    document.title = (r.title || "SANTO") + " · SANTO";
    if (soft) { window.scrollTo(0, sy); const f = had && had !== document.body && view.contains(had) ? had : focusId ? document.getElementById(focusId) : null; if (f) f.focus({ preventScroll: true }); }
    else { window.scrollTo(0, 0); const h1 = view.querySelector("h1"); if (h1) { h1.setAttribute("tabindex", "-1"); h1.focus({ preventScroll: true }); } }
  } catch (e) {
    if (seq !== renderSeq) return;
    if (e.status === 401) return;
    view.replaceChildren(h("div", { class: "board" }, empty("alert", "This page could not load", e.message || String(e), h("button", { class: "btn", onclick: () => render() }, "Try again"))));
  }
  $("#shell") && $("#shell").classList.remove("nav-open");
}
function pageHead(title, sub, ...acts) {
  return h("div", { class: "page-head" }, h("div", { class: "t" }, h("h1", null, title), sub ? h("p", null, sub) : null), acts.length ? h("div", { class: "acts" }, acts) : null);
}
