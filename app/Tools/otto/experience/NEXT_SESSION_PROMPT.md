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


=== WHERE THINGS STAND (2026-11-28, cycle 12) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty: every open item waits on another lane, on an
engine that is not installed, or on the Director (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (the commit message has each proof line):
- 4e6084a The approval card shows ai's "Check before approving" lines above the explanation's 260 px scrolling box (a planted-target warning sat at
  the box's end). The builder offers no "continue on error" on an approval (a stored one says so, with a button to remove it) and offers "still mark
  the run failed" (fail_at_end); later conditions can pick steps.<id>.status. A new dialog takes focus at once: an Escape sent as ANA opened over
  an event closed the event drawer underneath (reproduced, then fixed). Before the fix 3 of 5 e2e runs stopped early, two of them seen at "Explain
  this"; that race is the likely reason. Two diagnostic catches stay in web/e2e/run.mjs at those clicks.
- ace9510 A payload nested more than 40 levels is shown on one line (6 KB nested 3,000 deep made 18 MB of indented text).
- 77bd0bd ANA's chat says drafted titles and audit action names go to the local model (core df307c9); drafts.mjs section 11 proves with a stand-in
  model what is sent: draft titles and readiness, no event value.
- a294d8c BACKLOG replies. After the handoff: the two stale open backlog entries naming this lane were checked and marked (ANA chat drafts: done;
  PAR-9 console half: present, its two e2e checks pass). No commit had landed after 1048f9b at that check. QUEUE_IDLE.json now carries the
  "examined" list the Stop hook requires (each entry: "item", "why_not_actionable"); without it the declaration is refused.
- Checked, no change: security's longer posture "Fix:" command fits the Home card at 375 px (411c33d).

Verified on a clean export of 2108923: web/e2e/run.mjs GREEN 210/210, 108 screenshots, axe 0 (Saved/screens/2026-11-28T23-37-34). On a clean export
of d3beb7a: drafts.mjs 75/75, xss_e2e 21/21, web/*.test.ts + ui_render + admin_routes + brand 86 pass 0 fail. Full npm test was NOT run by this
lane, and `bash Tools/otto_verify.sh` is refused to workers by the guard. This lane pushed nothing (outward-facing).

One mistake, no damage seen: web/build.mjs was run once while security held the build lock. A leftover /tmp lock-output file said TAKEN after the
lock loop had been skipped. It writes only web/ui.js and ui.css (checked out by this lane). See Traps.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model (stand-in only);
the deep-payload freeze was never timed in a browser; in a browser: the "Remove that setting" button on a stored approval, the floor wording, the
"not confirmed" mark, ANA's floor-case sentence, a case with two or more failed runs (unit tests only); real CrowdStrike (fake only, built from
public docs); pack settings against a real pack host; the queue warning against a really full queue (SIMULATED status only); tripping a decoy from
the console; a schedule actually firing; password sign-in inside a tenant console.
Known limits: Home's draft counts can lag up to 30 s after a change made elsewhere. A hook page that already has drafts AND had seen an event
does not re-ask when new fields arrive; reload shows them. The server matches an undo's targets across runs but not a target named another way,
and the dialog says so. The failed-run warning stays on a case after a requeued run succeeds. The approval card finds ai's warnings by the exact
heading "Check before approving:" (web/approval_cautions.test.ts fails if ai rewords it).

How to run (take the build lock first):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts
  HF_E2E_NODE_MODULES=C:/Users/gusta/Desktop/HYPERFLOW/Tools/otto_dashboard/node_modules timeout 580 node web/e2e/run.mjs   (about 6 minutes)
  same variable, timeout 200 node web/e2e/drafts.mjs   (under 2 minutes)   and node server/security/xss_e2e.mjs
  When another lane's half-written server file stops the server: `git -c core.autocrlf=false -c core.eol=lf archive HEAD | tar -x -C <new dir under
  Saved/scratch>` and run the same commands inside it, in a subshell. Without those two settings build --check says STALE.

Traps:
- Never trust an old lock-output file: set a flag inside the wait loop, and read `otto_lock.sh status` before building.
- `cd` into a scratch directory moves the whole session: use a subshell.
- The bootstrap token is retired midway through the e2e (first admin created): checks after that must use the signed-in page or its token.
- A modal survives a hash change; reload or press Escape. Screenshot a dialog only after its fade (about 700 ms).
- A check that forces 500s removes only those entries from consoleErrors.
- Workflows are enabled with PATCH /api/workflows/:id {enabled}. Booleans come back as 1/0.
- Native element.append(null) prints "null"; use add() or "". A `hidden` attribute is overridden by .stack: put it on a plain wrapping div.
- .light-samples > li > span stretches: wrap a badge in a div. Text beside a warnline icon needs its own span or div with flex:1.
- Quoted bash heredocs and non-raw Python strings eat backslashes, and a long heredoc can fail to parse: write patch scripts with the Write
  tool, then run node --check or read the lines written.
- Do not rebuild or edit web/ while a browser run is queued or running.
- Build lock: the lanes contend for it. Wait in ONE foreground tool call under the 10-minute limit (poll every 0.3 s, give up before 580 s).
- With a tool connected, every hook gets that tool's drafts, even before its first event. Check "nothing drafted" states on a second, empty
  install (web/e2e/drafts.mjs section 10 does).
- A template fixture's `event` IS the body (templates/*.json fixtures[0].event).
- The guard refuses `git checkout -- <file>`; undo your own edit with the editor.
- TaskStop leaves Windows processes running: list them with Get-CimInstance Win32_Process, taskkill /T /F your own, list again.
- The guard refuses one command that both checks out and commits, and any lock taken under another name. Take the git lock and check out in an
  earlier call; commit with `-- <paths>` (git add new files first). Other lanes leave uncommitted files in the tree.

=== WAITS ON OTHERS ===
- core: ANA memory routes (APP-11); POST /api/secrets/:name/scopes (security asked, 2026-11-28; after it, Settings shows and sets each limit).
- ai: the unknown-field readiness warning ends with words meant for a drafting model (recheck: b6a4bb0 may have closed it); the handover brief's
  timeline shows a failed run only as a bare `run_failed` entry (its open questions now say it in words, 341c886).
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15 entry; console work only once core offers it).
- DIRECTOR (top of BACKLOG.md): ANA screen reading; the stale experience WAKE note; the lock script's two-step take (read, not reproduced).
  A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After other lanes commit, read what changed in replies the console reads
   (`git diff <your last commit>..HEAD -- server/engine server/store server/http server/app.ts server/ai server/ana server/drafted.ts`).
   At the end of this cycle core held server/engine and security held posture files uncommitted: read those commits.
2. When core's secret-scopes route lands: each secret's limit in Settings, shown and settable by an admin, with the server's refusals in words.
3. When core's memory routes land: the confirm screen (pick a subject and a role, no free text for the role) and notes beside the reading.
4. App against the SANTO page: docs compares them (docs/guide/page-vs-app.md; the repository's page TEXT, not the published copy, videos or
   images). Compare again after the page changes. Do not restyle the approved look.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
