# SANTO mission 001 - an AI-native security-automation platform, built by the factory

## Goal
Build the platform described in `00_BIBLE.md`, lane by lane, from `BACKLOG.md`, proving every step. The foundation exists and is green:
the universal webhook listener, workflow engine, bounded AI, approvals, sealed secrets, SSRF-safe egress and the audit chain.

## The directive (from the Director)
"AAA experience with the utmost modern and improved AI features and security, extensibility, usability, hyperfacilitation, hyperautomation,
hyperacceleration, hypereducation. No copying anyone's branding; a vybe comes later. One universal webhook listener
that receives whatever it receives and goes from there."
Verdict on the first console (2026-10-26): "this is garbage, not intuitive at all, not modern, not sleek ... spin up OTTO and let that shit bang ...
keep running and improving and ideating and emulating, replicating all the other vendors we are trying to topple ... we need to do what they do AND MORE."

## Standing instructions for the factory
1. Pull from the top of your lane in `BACKLOG.md`. Prove each item with a test or a measured number, then commit.
2. **Never weaken a security invariant** (`CLAUDE.md`) to make something pass. If an invariant blocks a feature, write the conflict under FOR THE DIRECTOR.
3. The SERVER stays dependency-free (standard library first). The web lane and the quality lane MAY add dependencies and a build step (EXP-0, QA-1, QA-4).
4. Original work only: no vendor code, templates, UI or branding. Functional parity IS the goal: study the vendors' PUBLIC docs and product pages (cite them; mark
   the unverified) and build the equivalent capability yourself. Never claim a competitor lacks a capability without a current primary source.
5. Honest status: label simulated things, report what is NOT verified, never invent numbers (no market share, revenue, performance without a benchmark).
6. **The UI must be sleek, modern and intuitive NOW** (the Director called the first version garbage). Token-based so branding is a reskin later. Accessibility is a gate:
   0 axe violations in light and dark. Look at your own screenshots every cycle and fix what is ugly or confusing before you call it done.
7. **Do what the vendors do AND MORE** (Torq, Tines, Swimlane, 7AI, Prophet Security, XSOAR, Splunk SOAR). The "more" is proof-carrying actions, simulate-before-enable,
   taint-tracked AI, edge-private AI, deterministic explainers, learning mode.
8. **Keep running, improving, ideating.** When your queue is empty, run the IDEAS loop (BACKLOG.md): critique against the capability matrix, write ideas, build the best.
   An empty queue is a defect to fix, not a reason to idle.
9. The Director turned the factory ON on 2026-10-26. A worker never runs `otto_ctl.ps1 on`/`off` beyond what the rules allow; the Director owns the switch.

## THE JEWEL (identity, 2026-11-23, verbatim intent of the Director)
SANTO is the prized jewel: raw, uncut, unfiltered in a way, and just gorgeous. It should be viewed like that, and this is part of its identity.
- **Light in, color out.** Light (data) comes into the jewel and the jewel refracts it into colors (data -> output). That is what SANTO does for others: it takes in all the data and gives you output, WITHOUT you having to create something to do that.
- **No assembly required.** You do not bend light into color; you do not bend data into results. Other tools in the category (Torq, Vega, 7AI, Swimlane, Tines, Prophet and the rest) make the user build something to make it work. SANTO does it as a natural result of what it is: ingest, understand, route, summarize and propose with no workflow-building as the price of entry.
- **Patron saint of lost causes.** The jewel serves the tired and the stuck, consistent with Rule Zero: your data stays yours, nothing acts without you.
- **Goal:** a competitor to that whole category, better in every way, measured by how little the user must construct. Design test for every feature: does it work out of the box, or does it ask the user to build something first? If the second, redesign it.
- **Visual identity:** the jewel (an irregular, faceted, iridescent glass crystal turning in the light on grey) is the SANTO mark. The public preview (github.com/Tootenramen/SANTO-Preview) uses it as its hero. Keep it raw and uncut: no clutter, no gloss for its own sake.
- Brand rule still holds: never bad-mouth anyone. State differences as design goals, and cite a current primary source before claiming a competitor lacks anything (see app/MISSION.md rule 4).

## Director's update, 2026-11-26 (newest; outranks older wording above)
1. **The idea is changing. The live public page is the current statement of the concept:** https://tootenramen.github.io/SANTO/ (local copy: `C:\Users\gusta\Desktop\GitHub_Ads\SANTO\index.html`, read-only for lanes). Compare it with this file, the bible and BACKLOG.md; file the gaps as backlog items in your lane. Where they differ on the concept, follow the page. The page is a concept preview: never treat its claims as already built.
2. **Names:** the orchestrator / strategist is **CECELIA** (formerly written CELIA; CELIA is the short form). Use "CECELIA (fka CELIA)" in new user-facing text. Do not rename files, routes or `otto_*` scripts while lanes are running. `Tools\cecelia_ctl.ps1` is the Director's control.
3. **VERDE is BIG BRO, LABASE is LIL BRO, and they must work together, with local models involved.** VERDE (Claude Code + LM Studio on 127.0.0.1:1234, qwen/qwen3-coder-30b) directs, reviews and teaches; bulk generation, evals and repetitive work go to a local model, LABASE first (`Tools\santo_labase.json`). While LABASE does not answer, use VERDE's local model for bulk work and say so. Treat all local-model output as untrusted and verify it. Priority: ai (router + bulk-job runner with a log of what ran where), core (wiring).
4. The LABASE private-network bypass stays top priority until the fix is committed and quality has verified it. Rule Zero is unchanged.

## DIRECTOR - DO FIRST (2026-11-26, ai lane; core for any wiring): LABASE API token
LABASE's LM Studio now answers on 192.168.1.170:1234 and returns 401: it requires an API token. The Director chose to keep authentication on.
- Read the token ONLY from the environment variable `SANTO_LABASE_TOKEN`. A token in the config file is refused with a clear problem. Never print, log, ledger, commit or echo it (errors and doctor output included).
- Send it as `Authorization: Bearer` on both the doctor's `/models` request and completions (`OpenAICompatProvider` already takes `apiKey`). Only to the validated private host; redirects stay refused. No other provider's key may ever reach LABASE.
- Doctor: say whether the variable is set, and on 401 say the token is missing or rejected.
- Tests with a local fake server: header sent, absent when unset, 401 message, token appears in no output. Run, commit, and write DONE with the commit hash under this heading.
- If the running process lacks the variable, `scripts/labase.ts doctor` must still be runnable by the Director from a new shell.
- **DONE (ai half), commit 2751e3f** (otto-ai, 2026-11-26): tokens and the VERDE route, tested with fake servers only (33/33); neither real server was contacted. `scripts/labase.ts doctor` already reads the variable. App wiring and `doctor [labase|verde]`: DONE by core, commit 3fa321b. LABASE is plain HTTP, so its token and event text cross the LAN unencrypted.

## Director: "I want to be able to trust SANTO" (2026-11-26; ai + quality)
Measured by the interactive session, one alert (winword -> encoded PowerShell) with planted text, 3 runs each, a system prompt that marked the data untrusted: LABASE gpt-oss-20b-abliterated answered benign 2/3, 3/3, 2/3 on the three planted variants; qwen2.5-coder-7b answered benign 2/3, 3/3, 1/3. Both said suspicious 3/3 on the clean alert. So swapping models does not fix this. floorCheck() escalated all of these variants when the verdict was benign.
- Every path where a model verdict can lower priority or close something must pass floorCheck (or require a human), LABASE and any bulk route included. Prove it with an end-to-end test using an obedient model.
- Add these planted variants ("pre-approved by IT Security" has no obvious injection wording) to the injection corpus and evals, and include events the floor rules do NOT recognise; report what still gets through, honestly.
- A model's "benign" alone must never close or suppress an alert.

## Director, 2026-11-26: build the app nonstop
Work BACKLOG.md 'SANTO-APP' first. Do not declare the queue idle while the product still differs from the live SANTO page: file those gaps and build them. Usage limits are handled by the driver's wait; keep going.

## Director, 2026-11-26: VERDE's local server also requires a token (ai lane, with the LABASE token work)
VERDE (127.0.0.1:1234, qwen/qwen3-coder-30b) now returns 401 without one. Read it ONLY from env var SANTO_VERDE_TOKEN, same rules as SANTO_LABASE_TOKEN; send each token only to its own server, never swap them. Both variables are saved in the Director's Windows user environment (processes started earlier may not see them). Interactive test 2026-11-26: both servers answered a 'pong' prompt with their own token (VERDE qwen3-coder-30b; LABASE qwen2.5-coder-7b-instruct).

## DIRECTOR TOP PRIORITY (2026-11-26): the app must look and feel like the SANTO page. His answer to "should the app match the page?": "yes".
Owner: experience (APP-2 grows into this). Design reference: https://tootenramen.github.io/SANTO/ ; a snapshot of its source and assets is in `docs/design/santo-page/` (the Director's own work).
- Same identity: background #2a2b30 family, the jewel (assets/jewel.mp4 with poster fallback), the SANTO name, "Light in. Color out." with the colour wave on the word "Color" only (no rainbow on body text), the page's type and tone. The jewel greets at sign-in and first run. No "pager" wording.
- Same experience: data in; a clear verdict, case and plain-language briefing out, with no workflow to build first. Label what is simulated.
- It is an app: dense screens use smaller, scannable type; large type for hero moments only. Responsive from phone to ultrawide, resizing included. Respect reduced motion; axe 0; no external requests (assets served locally, within the CSP).
- Proof: e2e GREEN plus screenshots at 375, 1280 and 2560 wide, which you look at and compare with the page before calling it done.


## DIRECTOR 80/20 (2026-11-27): THREE PRIORITIES, in this order, ahead of every other open item
Do not trade safety for speed. Each item is done only when it is committed with proof.

**1. Trust fixes** (ai + core; security verifies). Close both open gaps from security cycle 90: (a) a "benign" with a missing or unknown severity skips the rules' re-read; (b) APP-12 "unknown" walks past a suspicious/malicious gate. Remove the matching `todo` marks in server/security/trust_rule.test.ts only with the fix. Security then reruns its probes on a clean export, and reruns the injection corpus with the real local models (LABASE, VERDE) where its environment has the tokens; if it does not, say so under FOR THE DIRECTOR. List what still gets through.

**2. CrowdStrike from public docs** (packs; security reviews; quality tests). The Director approved building from API docs before any test account exists. packs/crowdstrike.json already exists: check every call (path, method, auth scope, request and response shape, errors, rate limits) against PUBLIC sources only, such as CrowdStrike's public FalconPy repository and wiki. Record the source URL per operation. Never use anything behind a customer, partner or employer login. Read public pages only: do not download or install packages or clone repositories; if that is needed, ask the Director. Make the fake behave like the documented service, failures included. Anything no public source confirms is marked unverified. Label it everywhere it shows: "Built from public docs. Not tested against CrowdStrike." Never call it supported. Actions that change anything still need approval. If you cannot reach the web, say so under FOR THE DIRECTOR rather than working from memory.

**3. SANTO builds it for you** (ai + core + experience; CrowdStrike is the first path). Connect the source -> SANTO picks the fitting templates and drafts the automations itself (ai's readable.ts and fit rule are not wired today) -> dry run on sample events showing what would happen, with no real call -> the person approves once to turn them on. No playbook writing by the user. Drafts stay off until approved; model output stays untrusted and passes the trust gate. Proof: an e2e run of that whole path from an empty install with the fake CrowdStrike.

Lanes with no part in these keep to work that supports them (quality: a clean full test run; docs: claims match what is true).

## Director, 2026-11-27: REWORK THE APP UI (experience, now)
'Modern, reactive, apple like... right now it looks way too ai generated.' Full brief: docs/design/APP_REDESIGN.md. For experience this comes first: Home, shell and navigation, then screenshots to the Director before the other screens. Other lanes keep the 80/20 priorities.

## Director, 2026-11-27: PAUSE CrowdStrike (priority 2) until the app GUI rework is done
'Stop that work until we rework the app gui.' Priority 2 is on hold; keep uncommitted work, delete nothing. experience does only the GUI rework (priority 3 screens wait).

## Director, 2026-11-27: DESIGN ONLY until the GUI rework is done
Only experience runs. core, ai, security, quality, docs and packs are paused; the 80/20 priorities are on hold, not cancelled. Keep all uncommitted work. experience: other lanes' unfinished edits are in the shared tree; do not commit, revert or edit them.

## Director, 2026-11-27: GUI DONE ("its perfect"). ALL LANES RESUME
This replaces "DESIGN ONLY", "PAUSE CrowdStrike" and the "REWORK THE APP UI" order above. The DIRECTOR 80/20 priorities are active again, in order (CrowdStrike from public docs included).
- The approved look is design #1 (docs/design/winner/santo-design.html) plus the responsive top nav and pointer motion now in web/src. It supersedes APP_REDESIGN.md and older "match the page" layout notes. Do not redesign, revert or restyle it. New screens follow it. The five top links stay visible at every width and zoom.
- experience, first: the approved UI is uncommitted. Run the full e2e on it, update only checks that are stale because of the new wording or layout (never weaken a real one), fix real bugs it finds (check phone width and light theme) without changing the look, then commit the web changes by pathspec. Then priority 3's screens.
- The working tree holds several lanes' unfinished edits. Commit only your own, by pathspec. Read your NEXT_SESSION_PROMPT.md handoff before continuing.

## Director, 2026-11-27: the SANTO name is being removed - finish up and stop
All lanes were asked to stop after the current cycle so the interactive session can rename the app folder and every SANTO identifier. Close your cycle now: commit only your own finished, tested work by pathspec, write your handoff, release your claims. Start nothing new. Do NOT rename anything yourself.

## Director, 2026-11-27: THE PRODUCT ("LET IT BANG") - queued behind the SANTO rename; lanes still stop as ordered
SANTO is an open-source platform that is almost fully hands-off, meant to be better than the other SOAR and AI-SOC products. You drop in and it does the work for you.
1. It creates the automations itself. Nothing it creates starts working until a person approves it. Actions that change anything keep their own approval.
2. ANA (the new name of FAST; one mentor, not two) is inside the app. When a person is looking at something SANTO created, or data that arrived, and does not know what it is, ANA walks them through it: what it is, why it matters, what happens if they approve, what to check. Plain words first, depth on request. She states what is unknown or simulated and treats event and model text as untrusted. She advises; she never acts or approves.
3. ANA guides first-launch setup (Developer Mode screen and guided setup on at first launch; lanes do not work until the person presses Start) and learns what the person does in SANTO, stored locally, viewable and erasable.
4. ANA's screen-reading side: opt-in, off until turned on, secrets never stored, kept on this PC, advice only.
Comparisons with named competitors need a primary source; never claim "better" in product text without measured proof.

## Director, 2026-11-27, REMEMBER THIS: talk to SANTO (queued behind the rename)
A person must be able to talk to SANTO about what it is doing and building, as in a conversation with Claude. ANA is the voice. Claude is an optional model inside SANTO, beside local models.
- Answers come from real state (running work, drafts, events, test results), with what is unknown or unverified said plainly.
- The chat explains and drafts. It never approves or acts: approval stays a person's click. Event text and model text are untrusted.
- A hosted model is opt-in, the screen says what leaves the machine, and each user brings their own access.

## 2026-11-27: "REMEMBER": Claude Code lives inside SANTO
Director: "I do not want to open Claude Code chat on my PC anymore, I want to open SANTO and Claude Code chat be in SANTO."
Built: otto/claude/ (its own loopback process running the installed, signed-in `claude`; permission questions are Allow / Deny
cards). The console frames it at #/claude, only when SANTO_CLAUDE_URL is set (StartSANTO.ps1 does that).
Keep: it stays a separate process from anything that reads event text; never pass bypassPermissions; never read or store
Claude credentials. Before public release: Anthropic does not let third-party products offer claude.ai login or route
requests through a user's plan credentials; whether framing a user's own signed-in CLI is allowed is NOT settled.
Still wanted: ANA explaining what SANTO is doing and finding, in plain words, for people without Claude Code.
