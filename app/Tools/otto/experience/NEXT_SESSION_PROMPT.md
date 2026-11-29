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


=== WHERE THINGS STAND (2026-11-29, cycle 14) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty again (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (each commit message has its proof line):
- dc5ef60 The secret Limit dialog starts from the saved limit (core's GET /api/secrets/limits); the list says what each limit is, by name.
- 0958e77 A page error: an address change while the console was still starting threw. Reproduced first, then fixed.
- 2162507, 4d0a55d A refused run is explained from the real messages (secret limit, unknown secret, moved address, each egress code).
- fa03312 A hook's drafts say when newer events change them, with a button; nothing redraws until pressed.
- d07abcb A case with a failed run says what became of a re-run. The warning stays.
- 76f8bc0 Confirmed facts: search and count past eight.   - a003f41, 699a3c5 More alarms are raised and worded.   - 738c88e Schedule words.
- eb96fcf Alarms with one title share a box that counts, so a burst cannot push a different one off screen.
- d486ad7 The Briefing counts the schedule ticks it left out and does not call them routine; `rerun_joined` is worded on a case.
- 3721c02, 92a29a3, c6892b9 Walk fixes and checks. Backlog: 85b5bb1, ac7e1b8, b51b4b7.

Verified on a clean export of d486ad7 (Saved/otto_sessions/experience/c14b/): run.mjs 212/212 axe 0, limits_memory 79/79, drafts 90/90,
xss_e2e 21/21, npm test 1441: 1438 pass, 1 skipped, 2 fail. The two: typecheck (TypeScript is not installed, so NO type check ran) and
docs selfhost.md (git archive "pathspec 'app'" because the export is inside the repo; it passed 1/1 in the real tree afterwards).
Later commits by other lanes are not covered. bash Tools/otto_verify.sh is refused to workers.
Also read in Edge by scratch probes: a real scheduled run on an injected clock (briefing and Home); "Remove that setting" on a stored approval
that had "continue if it fails" (button works, saving stored it without); a real call to a decoy webhook address (alarm and critical case);
~900 KB hostile payloads (no errors; opening the event froze the page 0.1 to 1.3 s, worst with a very large array; left as is).

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model (stand-in
only); the secret dialog with a poll source in a browser; the briefing's "not yet compared" line in a browser; the alarms from 699a3c5 were
shown in Edge only from hand-made audit entries (their field names were matched to the server's writes by reading, not by causing each);
pack settings against a real pack host; real CrowdStrike (fake only); a really full queue.
Open, cause not found: ONE drafts walk timed out at the ANA chat (the panel locator found nothing after Enter); four later runs passed.
web/e2e/drafts.mjs now records address, screen text and dialog count if it recurs. Read that before anything else if it does.
Known limits: a pack that declares a secret is ticked even if no workflow uses it. Home's draft counts can lag up to 30 s after a change
made elsewhere. The server matches an undo's targets across runs but not a target named another way. The approval card finds ai's warnings by
the exact heading "Check before approving:" (web/approval_cautions.test.ts fails if ai rewords it).

How to run (take the build lock first):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts
  HF_E2E_NODE_MODULES=C:/Users/gusta/Desktop/HYPERFLOW/Tools/otto_dashboard/node_modules timeout 580 node web/e2e/run.mjs   (about 6 minutes)
  same variable, timeout 300 node web/e2e/drafts.mjs   (about 4 minutes)   and node server/security/xss_e2e.mjs
  same variable, timeout 180 node web/e2e/limits_memory.mjs   (confirmed facts, secret limits, alarms; about 2 minutes)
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
- A patch script written through a Bash heredoc lost backslashes twice more this cycle (\s became s). Edit regexes with the editor.
- The guard checks the git lock BEFORE a command runs: take it in one call, add and commit in the next, release in that same call.
  Commit with explicit file paths (a folder path such as web is refused).
- otto-quality holds the build lock for long stretches: one wait of 9 minutes can come up empty. Wait again; do not build without it.
- Locks are taken as otto-experience. A refused command runs none of itself.
- run.mjs waits for fades to finish before axe (axeReady); call it before any new axe check.
- render() and the other console functions are inside ui.js's closure: a walk cannot call them. Dispatch a HashChangeEvent.
- sh Saved/scratch/exp_c14_clean.sh (scratch, not in git) exports HEAD and runs the four walks and npm test under the build lock, about
  10 minutes: run it in the background. Change its OUT folder first so earlier evidence stays.

=== WAITS ON OTHERS ===
- core: yesNoGaps (server/ai/author.ts) is not yet in workflowReadiness (server/app.ts has refGaps only). Then it gets its own heading.
- core: quality filed that a scheduled run whose approval timed out is counted as a quiet tick (tests/qa_schedule_expired.test.ts). The console
  shows the server's rows and counts, so it should need no change.
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15).
- docs: alarm grouping, the quiet-tick line and the joined-case words (BACKLOG top).
- DIRECTOR (top of BACKLOG.md): ANA screen reading; per-hook "no workflow picked this up" ([CD]); the lock script's two-step take (read, not
  reproduced). A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After other lanes commit, read what changed in replies the console reads
   (git diff b51b4b7..HEAD -- server/engine server/store server/http server/app.ts server/ai server/ana server/drafted.ts server/briefing.ts).
2. If the ANA chat timeout recurs, find its cause from what the walk records.
3. When core adds the yes/no list to readiness: its own heading beside readiness warnings.
4. App against the SANTO page: docs compares them (docs/guide/page-vs-app.md). Do not restyle the approved look.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
