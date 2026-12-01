// ===== Rotating a hook's secret: say what happens to the old one, and keep the new one on screen =====
// The server keeps the old secret working for 24 hours unless told otherwise (grace_s: 0 ends it at once). A person
// rotating because a secret leaked has to be able to say so. The new secret is shown once and the hook page redraws on
// every record, the rotation's own included, so what is shown is held here until the person leaves that page.

let shownSecret = null; // { hook, box }
const forgetShownSecret = () => { shownSecret = null; };
window.addEventListener("hashchange", () => {
  const at = parseHash();
  if (shownSecret && !(at.name === "hooks" && at.arg === shownSecret.hook)) forgetShownSecret();
});
const heldSecretBox = (hookId) => (shownSecret && shownSecret.hook === hookId ? shownSecret.box : null);

const OLD_SECRET_DAY = 86_400;
function oldSecretLine(previousUntil) {
  return previousUntil
    ? `The old secret keeps working until ${fmtTime(previousUntil)}. If it has leaked, rotate once more and choose to stop it now.`
    : "The old secret is refused from now on.";
}
function rotateDialog(hook) {
  const choice = (value, checked, title, text) => h("label", { class: "row", style: "gap:10px;align-items:flex-start;flex-wrap:nowrap" },
    h("input", { type: "radio", name: "old-secret", value: String(value), checked, style: "margin-top:3px" }),
    h("span", null, h("b", { style: "display:block" }, title), h("span", { class: "muted", style: "font-size:13px" }, text)));
  const err = h("p", { role: "alert", style: "margin:0;color:var(--bad)" });
  let close;
  const form = h("form", { class: "stack", onsubmit: async (e) => {
    e.preventDefault();
    const go1 = e.submitter; if (go1) go1.disabled = true;
    try {
      const graceS = Number(new FormData(form).get("old-secret"));
      const r = await api("POST", `/api/hooks/${hook.id}/rotate`, { grace_s: graceS });
      const sample = JSON.stringify((PRESETS.find((p) => p.auth === hook.auth) || PRESETS[0]).sample);
      const box = h("div", { class: "stack", tabindex: "-1", "data-testid": "rotated" },
        h("div", { class: "warnline" }, icon("key"), "Copy this secret now. It is sealed after you leave this page and cannot be shown again."),
        copyBlock(r.secret, "Copy secret"),
        h("p", { class: "muted", style: "margin:0;font-size:13px", "data-testid": "old-secret" }, oldSecretLine(r.previous_valid_until)),
        h("div", { class: "lab" }, "Signed test command"), snippetTabs(await senderSnippets(hook, r.secret, sample)));
      shownSecret = { hook: hook.id, box };
      close();
      await render(true);
      box.focus();
    } catch (x) { if (go1) go1.disabled = false; err.textContent = x.message; }
  } },
    h("p", { class: "muted", style: "margin:0" }, "A new secret is made and shown once. What should happen to the old one?"),
    choice(OLD_SECRET_DAY, true, "Keep the old one for 24 hours", "The tool keeps getting through while you update it. Whoever else holds the old secret gets through too."),
    choice(0, false, "Stop accepting the old one now", "Choose this if it may have leaked. The tool is refused until you give it the new secret, and an event it does not send again is lost."),
    err, h("button", { class: "btn danger", type: "submit", style: "align-self:flex-start" }, icon("key"), "Rotate"));
  close = modal("Rotate the secret", form);
}
