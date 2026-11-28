// ===== motion: the glass answers the pointer. Decoration only; none of it for touch or reduced motion. =====
// The top links share one highlight that glides to whatever is under the pointer or has the keyboard, then goes home.
function glideNav(nav) {
  const pill = h("i", { class: "glide", "aria-hidden": "true" });
  nav.prepend(pill);
  let held = null;
  const place = () => {
    const el = held || nav.querySelector('a[aria-current="page"]');
    const on = Boolean(el && el.offsetWidth);
    pill.style.opacity = on ? "1" : "0";
    if (on) { pill.style.width = el.offsetWidth + "px"; pill.style.transform = "translateX(" + el.offsetLeft + "px)"; }
  };
  const hold = (e) => { const a = e.target.closest("a"); if (a) { held = a; place(); } };
  const release = () => { held = null; place(); };
  nav.addEventListener("pointerover", hold);
  nav.addEventListener("focusin", hold);
  nav.addEventListener("pointerleave", release);
  nav.addEventListener("focusout", release);
  new MutationObserver(place).observe(nav, { subtree: true, attributeFilter: ["aria-current"] });
  if (window.ResizeObserver) new ResizeObserver(place).observe(nav);
}
// One set of listeners for the whole page, added once however often the screen is rebuilt.
let motionOn = false;
function livingGlass() {
  if (motionOn || wantsStill()) return;
  motionOn = true;
  // a new place slides in (a live refresh of the same place does not)
  new MutationObserver(() => {
    const v = $("#view");
    if (v && v.animate) v.animate([{ opacity: 0, translate: "0 14px" }, { opacity: 1, translate: "0 0" }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
  }).observe(document.body, { attributeFilter: ["data-route"] });
  if (!matchMedia("(hover: hover)").matches) return;
  let queued = null;
  document.addEventListener("pointermove", (e) => {
    if (queued) { queued = e; return; }
    queued = e;
    requestAnimationFrame(() => {
      const ev = queued; queued = null;
      // a soft light on the glass under the pointer
      const glass = ev.target.closest && ev.target.closest(".home-rows button, .folds, .card, .glass-cta, .btn.lg");
      if (glass) { const r = glass.getBoundingClientRect(); glass.style.setProperty("--mx", ev.clientX - r.left + "px"); glass.style.setProperty("--my", ev.clientY - r.top + "px"); }
      // the jewel leans a little toward the pointer
      const stage = $(".backdrop .jewel-stage");
      if (stage) stage.style.translate = ((ev.clientX / innerWidth - 0.5) * 22).toFixed(1) + "px " + ((ev.clientY / innerHeight - 0.5) * 16).toFixed(1) + "px";
    });
  }, { passive: true });
}
