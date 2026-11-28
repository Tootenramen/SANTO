"use strict";
// Everything from Claude Code is drawn with text nodes only: it can quote files and web pages, which are not trusted.
(() => {
  const $ = (id) => document.getElementById(id);
  // Characters that reorder or hide text could make the Allow / Deny card read differently from what will run, so they
  // are drawn as [U+XXXX]. Only the display changes. Built from code points: the source holds no invisible characters.
  const span = (from, to) => String.fromCharCode(from) + "-" + String.fromCharCode(to);
  const HIDDEN = new RegExp("[" + String.fromCharCode(0xad, 0x61c, 0xfeff) + span(0x200b, 0x200f) + span(0x2028, 0x202e) + span(0x2060, 0x2069) + span(0x7f, 0x9f) + "]|" + String.fromCharCode(13) + "(?!" + String.fromCharCode(10) + ")", "g");
  const shown = (s) => String(s).replace(HIDDEN, (c) => "[U+" + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") + "]");
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = shown(text); return e; };
  const log = $("log"), asks = $("asks"), box = $("text"), mode = $("mode");

  // The key arrives once in the address's #k= part, which is never sent to any server, and is then removed from the bar.
  const fromHash = /^#k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (fromHash) { localStorage.setItem("santo.claude.key", fromHash[1]); history.replaceState(null, "", location.pathname); }
  let key = localStorage.getItem("santo.claude.key") || "";

  let after = -1, live = null, busy = false; // -1: the first answer comes at once
  const call = async (path, body) => {
    const r = await fetch(path, { method: body === undefined ? "GET" : "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || "HTTP " + r.status), { status: r.status });
    return j;
  };
  const add = (node) => {
    const near = log.scrollHeight - log.scrollTop - log.clientHeight < 120;
    log.append(node);
    if (near) log.scrollTop = log.scrollHeight;
    return node;
  };
  const detail = (summary, text, cls) => { const d = el("details", cls); d.append(el("summary", "", summary), el("pre", "", text)); return d; };

  function show(e) {
    if (e.kind === "delta") { if (!live) live = add(el("div", "claude", "")); live.textContent += shown(e.text); log.scrollTop = log.scrollHeight; return; }
    if (e.kind === "text") { if (live) { live.textContent = shown(e.text); live = null; } else add(el("div", "claude", e.text)); return; }
    live = null;
    if (e.kind === "you") add(el("div", "you", e.text));
    else if (e.kind === "tool") add(detail("Using " + e.name, e.input, "tool"));
    else if (e.kind === "result") add(detail(e.error ? "Did not work" : "Result", e.text, e.error ? "tool bad" : "tool"));
    else if (e.kind === "answered") add(el("p", "note", e.behavior === "allow" ? "You allowed it." : "Denied."));
    else if (e.kind === "done" && !e.ok) add(el("p", "note bad", e.error || "The turn failed."));
    else if (e.kind === "new") log.replaceChildren();
  }

  let shownAsks = "";
  function drawAsks(list) {
    const sig = list.map((a) => a.id).join();
    if (sig === shownAsks) return;
    shownAsks = sig;
    asks.replaceChildren(...list.map((a) => {
      const card = el("section", "ask");
      card.setAttribute("aria-label", "Permission question");
      const answer = (behavior) => async () => { for (const b of card.querySelectorAll("button")) b.disabled = true; try { await call("/api/answer", { id: a.id, behavior }); } catch (x) { card.append(el("p", "note bad", x.message)); } };
      const yes = el("button", "yes", "Allow once"), no = el("button", "", "Deny");
      yes.type = no.type = "button";
      // A click that lands as the card appears is not a yes.
      yes.disabled = true; setTimeout(() => (yes.disabled = false), 700);
      yes.addEventListener("click", answer("allow")); no.addEventListener("click", answer("deny"));
      const row = el("div", "row"); row.append(yes, no);
      card.append(el("h2", "", "Claude Code asks to use " + a.tool), el("pre", "", a.input), row);
      return card;
    }));
  }

  async function loop() {
    for (;;) {
      try {
        const r = await call("/api/events?after=" + after);
        if (r.last < after) { log.replaceChildren(); after = -1; continue; }
        r.events.forEach(show);
        after = r.last;
        busy = r.busy;
        drawAsks(r.asks);
        $("status").textContent = r.asks.length ? "Waiting for your answer" : busy ? "Working" : "Ready";
        $("status").title = r.project;
        $("stop").hidden = !busy; $("send").hidden = busy; $("new").disabled = busy;
      } catch (x) {
        if (x.status === 401) {
          $("status").textContent = "Locked";
          log.replaceChildren(el("p", "note", "This screen needs its key. Run StartSANTO.ps1 -Unlock once, then reload."));
          return;
        }
        $("status").textContent = "Not reachable";
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }

  async function submit() {
    const text = box.value.trim();
    if (!text || busy) return;
    try { await call("/api/send", { text, mode: mode.value }); box.value = ""; }
    catch (x) { add(el("p", "note bad", x.message)); }
  }
  $("compose").addEventListener("submit", (e) => { e.preventDefault(); submit(); });
  box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  $("stop").addEventListener("click", () => call("/api/stop", {}).catch(() => {}));
  $("new").addEventListener("click", () => call("/api/new", {}).catch((x) => add(el("p", "note bad", x.message))));
  // a key pasted into the address while the page is open
  addEventListener("hashchange", () => location.reload());
  loop();
})();
