# SANTO app redesign (Director, 2026-11-27)

The Director: "rework this app ui, make it follow the same design methodology as we did for SANTO. It needs to be modern,
reactive, apple like... right now it looks way too ai generated." Owner: experience. Reference: the SANTO page
(`docs/design/santo-page/`). This is a rework of layout and hierarchy, not another reskin: new tokens alone do not pass.

## Why it looks generated today (seen in Saved/screens/2026-11-27T17-31-17)
- Boxes inside boxes inside a box. Home is one card holding cards holding bordered rows.
- Everything shouts: uppercase pill badges, bold headings and buttons on every row, so nothing leads.
- Four stat tiles in four colours with progress bars that mean nothing. A generic dashboard.
- Nineteen sidebar links with icons, cut off partway down a long page.
- Rows are walls of equal-sized text, with scoring arithmetic and internal ids shown by default.
- Explanations and reassurance on every panel. A struck-through checklist and a posture list crowd the work.

## The method (what made the page work)
One idea per screen. Big confident type for the one thing that matters, quiet for the rest. Generous space.
The jewel is the identity; colour is rare and means something. Plain words.

## Direction
- **Home answers one question: what needs me now?** One large plain headline, then the top three items, then
  decisions waiting. Counts become one quiet line. Onboarding disappears once done. Posture is one line that
  opens its details. Activity and guardrails move off Home.
- **Rows, not cards.** A grouped list on one surface with hairline separators. One status mark and one title per
  row, one plain sentence under it. Score parts, rule tags and ids sit behind "Why".
- **Type does the hierarchy.** About four sizes. Sentence case. No uppercase pills; severity is a dot plus a word.
  Sans stack starts with the system font (-apple-system, "Segoe UI Variable", "Segoe UI").
- **Colour:** graphite and white ink, one accent, red and amber only for risk. The spectrum stays on the jewel
  and the word "Color". Light theme equally finished.
- **One primary action per view.** Secondary actions are text buttons or appear on the row.
- **Navigation:** at most five top places (suggested: Home, Inbox/approvals, Cases, Automations, Trust); the rest
  one level down or in the command palette. It stays fixed while content scrolls. Phone gets a bottom bar.
- **Reactive:** press feedback at once, 150 to 300 ms eased transitions, drawers slide with an opaque surface,
  skeletons while loading, live updates without jumps. Translucent blur only on navigation and overlays, with
  text contrast kept. Respect reduced motion.

## Must not be lost
Every route and feature stays reachable. Untrusted model output stays visibly marked. SIMULATED stays labelled.
Approval screens keep every consequence and exact step visible: never hide those behind "Why".
No external requests, CSP unchanged, axe 0, e2e green.

## Order and proof
1. Home, the shell and navigation ONLY. Screenshots at 375, 1280 and 2560, dark and light, before and after.
   Look at them yourself. Commit, then send the Director session the paths and wait for his reaction
   before restyling the remaining screens (keep doing priority 3 plumbing meanwhile).
2. Roll the approved language through every screen, with the priority 3 screens built in it.
