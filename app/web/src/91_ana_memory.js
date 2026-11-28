// ===== ANA's memory of how you use SANTO =====
// The smallest honest version: which screens this person opened, how often and when. Kept in this browser only, per
// signed-in name. No page contents, record ids, typed text or event data. A person can read all of it, pause it and
// erase it. It is not sent to the server or to any model, and it changes nothing SANTO does.
const memKey = () => "ana.mem." + ((S.me && S.me.name) || "token") + BASE;
function memRead() {
  try { const m = JSON.parse(store.get(memKey(), "")); return m && typeof m.pages === "object" ? m : { pages: {} }; } catch { return { pages: {} }; }
}
function memNote(name) {
  if (store.get("ana.mem.off", "") === "1" || !S.token || !Object.hasOwn(ANA_PAGES, name)) return;
  const m = memRead(), was = Object.hasOwn(m.pages, name) ? m.pages[name] : { n: 0 };
  m.pages[name] = { n: was.n + 1, last: Date.now() };
  store.set(memKey(), JSON.stringify(m));
}
window.addEventListener("hashchange", () => memNote(parseHash().name));

function anaMemory() {
  const box = h("div", { class: "stack", style: "gap:6px", "data-testid": "ana-memory" });
  // redrawing removes the pressed button: put the keyboard back inside the panel, or Escape stops working
  const keep = () => box.querySelector("button").focus();
  const draw = () => {
    const off = store.get("ana.mem.off", "") === "1";
    const seen = Object.entries(memRead().pages).filter(([k]) => Object.hasOwn(ANA_PAGES, k)).sort((a, b) => b[1].n - a[1].n);
    const unvisited = ["approvals", "cases", "workflows", "audit"].filter((p) => !seen.some(([k]) => k === p));
    add((box.replaceChildren(), box), [
      anaText(off ? "I am not recording. What I already noted is below until you erase it." : "I note which screens you open, in this browser only. No page contents or typing, and it is not sent anywhere."),
      seen.length ? h("details", { class: "io" }, h("summary", null, `What I remember (${plural(seen.length, "screen")})`), anaList(seen.map(([k, v]) => `${k}: opened ${plural(v.n, "time")}, last ${ago(v.last)}`))) : anaText("I remember nothing yet."),
      seen.length && unvisited.length && !off ? anaText("You have not opened these here yet: " + unvisited.join(", ") + ".") : null,
      h("div", { class: "row" },
        h("button", { class: "btn sm", type: "button", onclick: () => { store.set("ana.mem.off", off ? "" : "1"); draw(); keep(); } }, off ? "Start remembering" : "Stop remembering"),
        h("button", { class: "btn sm danger", type: "button", disabled: !seen.length, onclick: () => { store.set(memKey(), ""); draw(); keep(); } }, "Erase it all"))]);
  };
  draw();
  return anaLine("My memory of how you work", box);
}
