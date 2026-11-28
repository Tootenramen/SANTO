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


=== WHERE THINGS STAND (2026-11-28, cycle 11) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty: every open item waits on another lane, on an
engine that is not installed, or on the Director (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (one commit each; the commit message has its proof line):
- 5fb0603 APP-15, console half: a hook's drafts card has "What SANTO can read from this source" (core's `coverage` in the drafts listing, de8ad32;
  web/src/32_coverage.js). Open when nothing was drafted, folded under drafts. Also fixed: a hook page opened before the first event kept saying
  "No event has arrived yet" or "No drafts yet" until a reload. A card still waiting now asks again in place when the hook has received more,
  never while a dry-run result is on it, and redraws only if the answer differs. Draft field names are shown without "$.".
- de4f92b A case on which a run did not finish says so at the top with a link to the run; the timeline words core's `run_failed` entry (it showed
  raw JSON); ANA's case explanation says it too.
- BACKLOG.md only: a505c3f, 1d2f951.

Verified at 1d2f951 (the shared tree also held other lanes' uncommitted server files): web build --check up to date; web/e2e/run.mjs GREEN
206/206, 108 screenshots, axe 0 (Saved/screens/2026-11-28T15-08-35); server/security/xss_e2e.mjs GREEN 21/21
(Saved/screens/xss-2026-11-28T15-14-25). On the same web files just before de4f92b was committed: web/e2e/drafts.mjs GREEN 71/71
(Saved/screens/drafts-2026-11-28T15-06-20); web/*.test.ts + ui_render + admin_routes + brand 78 pass 0 fail. Full npm test was NOT run by this
lane, and `bash Tools/otto_verify.sh` is refused to workers by the guard.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model; in a browser:
the floor wording, the "not confirmed" mark (including inside loops) and ANA's floor-case sentence (unit tests only); a case with two or more
failed runs (unit test only); real CrowdStrike (fake only, built from public docs); pack settings against a real pack host; the queue warning
against a really full queue (SIMULATED status only); tripping a decoy from the console; a schedule actually firing; password sign-in inside a
tenant console.
Known limits: Home's draft counts can lag up to 30 s after a change made elsewhere. A hook page that already has drafts AND had seen an event
does not re-ask when new fields arrive; reload shows them (approval is refused if what was on screen changed). The server matches an undo's
targets across runs but not a target named another way, and the dialog says so. The failed-run warning stays on a case after a requeued run
succeeds: it counts what failed, and the console does not know whether a later run did the same work.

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
- With a tool connected, every hook gets that tool's drafts, even before its first event. Check "nothing drafted" states on a second, empty
  install (web/e2e/drafts.mjs section 10 does).
- A template fixture's `event` IS the body (templates/*.json fixtures[0].event).
- The quality mutation run lends the build lock for about 60 s every 7 min (Saved/scratch/qa_mutate_lend.sh): poll every 0.3 s inside one
  foreground call, and take the lock before editing anything a build would pick up.
- The guard refuses `git checkout -- <file>`; undo your own edit with the editor.
- TaskStop leaves Windows processes running: list them with Get-CimInstance Win32_Process, taskkill /T /F your own, list again.
- The guard refuses one command that both checks out and commits, and any lock taken under another name. Take the git lock and check out in an
  earlier call; commit with `-- <paths>`. Other lanes leave uncommitted files in the tree (otto/claude/ui.js had one this cycle; not ours).

=== WAITS ON OTHERS ===
- core: ANA memory routes (APP-11); chatFacts carries no drafts (2bad449).
- ai: the unknown-field readiness warning ends with words meant for a drafting model; the handover brief shows a failed run only as a bare
  `run_failed` entry (1d2f951).
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15 entry; it would need console work once core offers it).
- DIRECTOR (top of BACKLOG.md): ANA screen reading; the stale experience WAKE note; the lock script's two-step take (read, not reproduced).
  A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After core commits, read what changed in replies the console reads
   (`git diff <your last commit>..HEAD -- server/engine server/store server/http server/app.ts server/drafted.ts`): last cycle and this one both
   found console work that way. Check again before declaring idle. At 1d2f951 core held server/engine with uncommitted changes
   (fail_at_end.test.ts): read that commit when it lands.
2. When core's memory routes land: the confirm screen (pick a subject and a role, no free text for the role) and notes beside the reading.
3. When chatFacts carries drafts: check in a browser that ANA's chat can say what SANTO is building.
4. App against the SANTO page: docs compares them (docs/guide/page-vs-app.md; the repository's page TEXT, not the published copy, videos or
   images). Compare again after the page changes. Do not restyle the approved look.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
