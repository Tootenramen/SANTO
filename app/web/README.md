# web/ - the operator console

Dependency-free, framework-free. Sources in `web/src`, bundled by `node web/build.mjs` into the two files the admin
server serves (`/ui.js`, `/ui.css`; see `server/http/admin.ts`). **Commit the bundle**: the server has no build step.

```
web/src/tokens.css     ALL brand values (colours, type, radii, motion), light + dark. A reskin edits this file only.
web/src/05_brand.js    the SANTO identity: the jewel, "Light in. Color out." (reference: docs/design/santo-page/); styles at the end of app.css
web/brand/             jewel.mp4 (960x540, 30 fps, no audio, re-encoded from the page's film) + poster.jpg, served at /brand/ by this server
web/src/app.css        layout and components; colours only via tokens
web/src/00_core.js     h() DOM helper (text nodes only, never innerHTML), icons, api(), toasts, overlays, router
web/src/10_shell.js    login, layout, live feed (tails the audit chain), command palette, shortcuts
web/src/20_home.js     Home: needs-you rows, waiting approvals, what SANTO drafted and nobody has turned on, setup, feed
web/src/30_hooks.js    Hooks, hook detail, browser-side signed curl (WebCrypto HMAC), first-run wizard
web/src/31_drafts.js   "SANTO built these for you" on a hook: exact steps, dry run, one approval
web/src/40_events.js   Events (immutable raw store), event drawer, replay
web/src/50_workflows.js Workflows list + visual builder (canvas, inspector, field picker, condition builder, taint lint)
web/src/60_runs.js     Runs, step timeline, UNTRUSTED AI blocks, taint markers, the "why" explainer
web/src/70_approvals.js Approvals inbox with "if you approve" consequences (method, URL, secret NAMES)
web/src/80_more.js     Cases, Library (original templates), Learn (self-checking labs), Audit chain, Settings
web/src/87_celia.js     Agent gate: CELIA decisions, grants (issue/revoke, human session), chain verify, policy lint
web/src/88_insight.js  AI surfaces: approval rationale + exact requests, second reading, scope (retro-hunt), replay, case brief, tuning suggestions
web/src/90_ana.js      ANA: explains a screen, event, case, run, draft or waiting approval from records; chat; setup; Developer Mode
web/src/91_ana_memory.js, 92_tour.js  what ANA remembers (screen names, this browser) and the walkthrough
web/src/99_boot.js     boot
web/e2e/run.mjs        real-browser e2e + screenshots (1280/375, light/dark) + axe -> Saved/screens/<stamp>/
web/e2e/drafts.mjs     the draft path from an empty install against the fake CrowdStrike (built from public docs, never tested against it)
```

Rules the code keeps:
- Untrusted data (event payloads, AI output, names) is only ever rendered as text. `h()` cannot create HTML from a string.
- The API token lives in `sessionStorage` and travels as a header (no cookie, so no CSRF surface).
- AI output is shown inside a striped "UNTRUSTED" band everywhere it appears. Where it comes from is decided by
  `aiSources()` in `00_core.js`, which follows the engine into loops and parallel branches: use it, not `type === "ai"`.
- Bidirectional overrides and non-newline line breaks are drawn as `[U+XXXX]`, so untrusted text cannot reorder or fake
  what a person reads. This covers text added through `h()`/`add()`: pass lists to `add()`, not to `append()`, which also
  prints a literal "null" for a missing item.
- A tenant's console is served under `/t/<id>/`. Requests go through `api()` or `fetch(BASE + ...)`, and the sign-in
  is stored under `TOKEN_KEY` (a saved ingress URL under `INGRESS_KEY`); a bare `fetch("/api/...")` would reach the default install.
- Anything that lists what an approval or an enable will do must walk every step type (`consequences.test.ts` pins it).
- Approving something always takes a deliberate click or Enter. The `A`/`R` shortcuts only move focus.

Constraints from the server (owned by the core lane; requests are under FOR THE DIRECTOR in BACKLOG.md):
- Only `/`, `/ui.js` and `/ui.css` are served and the CSP has no `font-src`, so Inter is used only if installed locally.
- There is no push channel, so "live" means tailing `/api/audit` every 2.5 s (paused while the tab is hidden).

Run the e2e: `node web/e2e/run.mjs` (needs Microsoft Edge; borrows playwright-core and axe-core from
`Tools/otto_dashboard/node_modules`). Take the `build` lock first.
