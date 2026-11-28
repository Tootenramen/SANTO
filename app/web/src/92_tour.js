// ===== the walkthrough =====
// A card that stays beside the real screens and takes a person through them. It only navigates: it presses nothing,
// creates nothing and changes nothing, so it is safe on a live install.
const TOUR = [
  ["home", "Light in. Color out.", "Your tools send alerts in. SANTO turns them into verdicts, cases and briefings. Home shows what needs you."],
  ["hooks", "1. Connect a tool", "A hook is the address a tool sends alerts to. Connect a tool (top right) makes one."],
  ["hooks", "2. SANTO builds it for you", "Open a hook and look for \"SANTO built these for you\". Read a draft, press Explain this, try it on a sample, then approve it. Nothing runs before that."],
  ["approvals", "3. You approve the actions", "When a run reaches a step that waits for you, it lands here with what happens next."],
  ["cases", "4. Cases keep the story", "One folder per problem: evidence, notes and status."],
  ["audit", "5. Everything is on the record", "The audit chain shows what happened and who decided it. Verify checks it."],
  ["home", "Ask ANA any time", "Ask ANA (top bar) explains the screen you are on. With a local model connected, you can chat with her. She never acts or approves."],
];
function tourStop() { const c = $("#tour"); if (c) c.remove(); }
function tourShow(i) {
  tourStop();
  const [route, title, text] = TOUR[i];
  if (parseHash().name !== route) go(route);
  const last = i === TOUR.length - 1;
  const next = h("button", { class: "btn primary sm", type: "button", onclick: () => (last ? tourStop() : tourShow(i + 1)) }, last ? "Done" : "Next");
  const card = h("aside", { id: "tour", class: "tour", "aria-label": "Walkthrough", onkeydown: (e) => { if (e.key === "Escape") tourStop(); } },
    h("div", { class: "lab" }, `Walkthrough ${i + 1} of ${TOUR.length}`),
    h("h2", null, title), h("p", { role: "status" }, text),
    h("div", { class: "row" }, h("button", { class: "btn ghost sm", type: "button", onclick: tourStop }, "Close"), h("span", { style: "flex:1" }),
      i ? h("button", { class: "btn sm", type: "button", onclick: () => tourShow(i - 1) }, "Back") : null, next));
  document.body.append(card);
  next.focus({ preventScroll: true });
  // the page redraws and takes focus for its heading: give it back to the card so the keyboard can carry on
  setTimeout(() => { if (card.isConnected && !overlayStack.length) next.focus({ preventScroll: true }); }, 400);
}
