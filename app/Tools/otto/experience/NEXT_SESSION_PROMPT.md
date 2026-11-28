Continuing work on SANTO. You are OTTO's worker for category experience. Read `Tools/otto/experience/NEXT_SESSION_PROMPT.md`'s
WHERE THINGS STAND first, then the top of BACKLOG.md ("FOR THE DIRECTOR"), then 00_RULES.md if you have not this session.

=========================================================================================================
###  THE ONE RULE THAT MATTERS, READ IT THREE TIMES:                                                    ###
###                                                                                                     ###
###  DO NOT ASK QUESTIONS. DO NOT STOP. DO NOT END YOUR TURN.                                           ###
###  WORK CONTINUOUSLY UNTIL THE WORK THRESHOLD OF THE CONTEXT WINDOW. NOT BEFORE.                      ###
###                                                                                                     ###
###  This session is one cycle of Tools/otto_loop.ps1. A Stop hook (Tools/otto_stop_hook.py) measures    ###
###  the context and REFUSES to let the turn end below the work threshold (default 80%), and between     ###
###  that and the verify threshold (default 95%) refuses until you have rewritten THIS FILE as the      ###
###  handoff for the next session. Nobody is watching; nobody can answer a question.                    ###
###                                                                                                     ###
###  - Finishing a batch is NOT a stop. A milestone is NOT a stop. A report is NOT a stop.               ###
###  - Anything that needs the DIRECTOR's decision, hands, a real device, or new art does NOT block you:  ###
###    add it under FOR THE DIRECTOR at the top of BACKLOG.md, skip it, take the next item.              ###
###  - Never write "should I do A or B?" / "next I'll...". Pick, and do it now.                          ###
###  - The ONLY real stops: destructive or irreversible actions, outward-facing actions (publishing,     ###
###    sending, deploying), or the context window reaching the verify threshold.                        ###
###                                                                                                     ###
###  AT THE WORK THRESHOLD (the hook will tell you): ONE full verification pass - bash                  ###
###  Tools/otto_verify.sh. Fix what it finds. Then REWRITE this file, keeping this header verbatim and   ###
###  replacing WHERE THINGS STAND / WHAT TO BUILD NEXT with the truth: what landed, what is verified,   ###
###  what is broken or placeholder, what waits on the DIRECTOR, the next items in order. Commit it.      ###
###  Send the DIRECTOR the report and the key evidence. Then end the turn.                              ###
=========================================================================================================

=== THE GOAL (the DIRECTOR, 2026-10-26) ===
SANTO is an AI-native security-automation platform (SOAR / AI-SOC category) built around ONE universal webhook listener that receives whatever any tool sends, with bounded AI, human approval for anything that acts, and a hash-chained, verifiable audit. The Director wants an AAA experience with the most modern AI features and security, plus extensibility, usability, hyperfacilitation, hyperautomation, hyperacceleration and hypereducation. Original work only, plain UI (a vybe comes later). Read 00_BIBLE.md for the pillars and the security stance; the stance is non-negotiable. VERDICT FROM THE DIRECTOR (2026-10-26): the first console was 'garbage, not intuitive, not modern, not sleek'; do what Torq, Tines, Swimlane, 7AI and Prophet Security do AND MORE; keep running, improving and ideating. BACKLOG.md P0-NOW outranks everything. The factory is ON; the Director owns the switch.

=== HOW TO WORK ===
- Build, fix, commit as you go. One commit per verified change; the message says what changed and the line that
  proves it.
- Check out what you touch (`bash Tools/otto_lock.sh checkout <path> <you> "<why>"`). Take the `build` lock before any
  build or run, and release every lock before the turn ends.
- Launches (anything the profile gates) are refused below the launch threshold. Build, read, and write until then.
- Evidence goes to files under `Saved/`; read them yourself. Never ask for a paste.
- Review your own diff in small batches as you go; the highest-value bugs are found by reading, not by running.


=== WHERE THINGS STAND (2026-11-28, cycle 10) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty: every open item waits on another lane, on an
engine that is not installed, or on the Director (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (one commit each; the commit message has its proof line):
- 41e8ec7 ANA explains data that arrived, a case and a waiting decision, from SANTO's records only.
- 9d527b9 Rollback: core refuses a rollback whose undo another run also holds until shared_ok is sent, and the console could not send it. The
  dialog now names those runs and sends it only with a required box ticked; dialog and run page list what has no undo. Also: Home lists what SANTO
  drafted per hook; drafts start folded except one (hook page at 375 px 9387 -> 3823 px); ANA keeps conditions and expressions under
  "Exact details" and leaves warnings and targets in view; untitled events no longer show an internal id; one missing key is counted once.
- d06072b Approval cards show each untested pack's own words (CrowdStrike: "Built from public docs. Not tested against CrowdStrike."); the floor
  note no longer says the model rated an alert when it sent no rating.
- cd11588 A step whose reply does not show the change was accepted (core: confirmed:false) is marked "not confirmed"; rollback wording matches
  core's overlap guard.
- 9e8c58d Readiness warnings (references that would come out blank) are shown on the checklist, on ready drafts and after a save. Also fixed a
  drafts.mjs check that could not fail: it asked with the retired setup token and passed on "unauthorized".
- 0eb6a6d ANA says the fixed rules, not the automation, opened a case the engine opened by itself (core f3a1546).
- BACKLOG.md only: 87e117c, f859127, 2bad449, 84ba4ba, 4235578, d029aa5, 2298233.

Verified at 0eb6a6d (final injection proof at 71ea3ef): web build --check up to date; web/*.test.ts + server/security/ui_render.test.ts 69 pass
0 fail; web/e2e/run.mjs GREEN 206/206, 108 screenshots, axe 0 (Saved/screens/2026-11-28T13-37-39); web/e2e/drafts.mjs GREEN 45/45 at 9e8c58d
(the whole "SANTO builds it for you" path from an empty install with the fake CrowdStrike, a two-run shared rollback and a readiness warning;
Saved/screens/drafts-2026-11-28T13-21-50); server/security/xss_e2e.mjs GREEN 21/21 (Saved/screens/xss-2026-11-28T13-44-37).
Full npm test was NOT run by this lane. The docs lane's run on a clean clone of 41c056c (older than cd11588) reported 1004 tests, 997 pass,
1 fail (typecheck: TypeScript not installed), 1 skipped, 5 todo. `bash Tools/otto_verify.sh` is refused to workers by the guard.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model; in a browser:
the floor wording, the "not confirmed" mark and ANA's floor-case sentence (unit tests only, the last two on records the real engine wrote); real
CrowdStrike (fake only, built from public docs); pack settings against a real pack host; the queue warning against a really full queue
(SIMULATED status only); tripping a decoy from the console; a schedule actually firing; password sign-in inside a tenant console.
Known limits: Home's draft counts can lag up to 30 s after a change made elsewhere (a change made in this browser shows at once). The server
matches an undo's targets across runs (any order, any overlap) but not a target named another way, and the dialog says so.
Since core's ba9585e, loop and parallel steps carry unconfirmed calls in the outer record's `requests` (first 20; every one is in the audit),
which is where the console already reads them. No console change needed: checked by reading the diff, NOT run against a loop in a browser or
a test. The same commit stops quoting a model severity when there is no rating the rules know; floorLines already handles that. Core's
a905e49 note says nothing is required from experience.

How to run (take the build lock first):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts
  HF_E2E_NODE_MODULES=C:/Users/gusta/Desktop/HYPERFLOW/Tools/otto_dashboard/node_modules timeout 580 node web/e2e/run.mjs   (about 6 minutes)
  same variable, timeout 200 node web/e2e/drafts.mjs   (under 1 minute)   and node server/security/xss_e2e.mjs

Traps:
- The bootstrap token is retired midway through the e2e (first admin created): checks after that must use the signed-in page or its token.
- A modal survives a hash change; reload or press Escape. Screenshot a dialog only after its fade (about 700 ms).
- A check that forces 500s removes only those entries from consoleErrors.
- Workflows are enabled with PATCH /api/workflows/:id {enabled}. Booleans come back as 1/0.
- Native element.append(null) prints "null"; use add() or "".
- .light-samples > li > span stretches: wrap a badge in a div. Text beside a warnline icon needs its own span with flex:1.
- Quoted bash heredocs collapse backslashes: write patch scripts with the Write tool.
- Do not rebuild or edit web/ while a browser run is queued or running.
- Build lock: the lanes contend for it, and one quality mutation run held it over 25 minutes. Waiting in ONE foreground tool call
  (until take ...; do sleep 3; done, with a retry cap under the 10-minute tool limit) avoids dozens of empty "waiting" replies.
- TaskStop leaves Windows processes running: list them with Get-CimInstance Win32_Process, taskkill /T /F your own, list again.
- The guard refuses one command that both checks out and commits, and any lock taken under another name. Take the git lock and check out in an
  earlier call; commit with `-- <paths>`. Other lanes leave uncommitted files in the tree (otto/claude/ui.js had one this cycle; not ours).

=== WAITS ON OTHERS ===
- core: ANA memory routes (APP-11); chatFacts carries no drafts (2bad449).
- ai: the unknown-field readiness warning ends with words meant for a drafting model.
- packs + ai: APP-15.
- DIRECTOR (top of BACKLOG.md): ANA screen reading; the stale experience WAKE note; the lock script's two-step take (read, not reproduced).
  A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After core commits, read what changed in replies the console reads: this
   cycle a new server refusal (shared_ok) left the console with no way to finish a rollback, and three more core changes (confirmed:false,
   readiness warnings, engine-opened cases) needed console work. Check again before declaring idle: read the commits since your last one.
2. When core's memory routes land: the confirm screen (pick a subject and a role, no free text for the role) and notes beside the reading.
3. When chatFacts carries drafts: check in a browser that ANA's chat can say what SANTO is building.
4. App against the SANTO page: docs compared them today (docs/guide/page-vs-app.md, 5e8091e: the repository's page TEXT, not the published
   copy, videos or images). Read there, no gap is experience's. Compare again after the page changes. Do not restyle the approved look.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
