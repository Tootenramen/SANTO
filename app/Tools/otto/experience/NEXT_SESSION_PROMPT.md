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


=== WHERE THINGS STAND (2026-11-29, cycle 15) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty again (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (each commit message has its proof line):
- 732e378 A run step and a dry-run step name the fields that were cut to a service's length limit; a dry run explains
  NOT-KNOWN-IN-A-DRY-RUN (web/clipped.test.ts, records written by the real engine).
- 4f591a6 A run with only changes that have no undo no longer shows an empty gap.  Backlog asks to core and docs.
- 6d1a96a core's `condition_warnings` (yes/no conditions) have their own heading wherever blank-reference warnings show, and a save
  with only those opens the dialog (web/readiness_warnings.test.ts). Backlog: 197f83a. docs has written both (dd22106, c234b81).

Verified on a clean export of 11cfeef (Saved/otto_sessions/experience/c15b/): run.mjs 212/212 axe 0, limits_memory 79/79, drafts 90/90,
xss_e2e 21/21, npm test 1515: 1512 pass, 1 skipped, 2 fail. The two: typecheck (TypeScript is not installed, so NO type check ran) and
docs selfhost.md (git archive "pathspec 'app'" because the export is inside the repo; it passed 1/1 in the real tree afterwards,
c15/selfhost_real_tree.txt). Commits after 11cfeef (605778d, templates, and any later) are not covered. bash Tools/otto_verify.sh is refused to workers.
The two new notes and the two warning headings were also read in Edge by scratch probes (c15/probe.txt, probe2.txt: axe 0, no sideways
scroll at 1280 and 375, light and dark; stand-in service). The four walks do NOT assert them; only the unit tests and probes do.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model (stand-in
only); the secret dialog with a poll source in a browser; the briefing's "not yet compared" line in a browser; the alarms from 699a3c5 were
shown in Edge only from hand-made audit entries; pack settings against a real pack host; real CrowdStrike (fake only); a really full queue;
the cut-field note against a real vendor.
Open, cause not found: ONE drafts walk in cycle 14 timed out at the ANA chat; it did not recur this cycle (90/90). web/e2e/drafts.mjs
records address, screen text and dialog count if it does. Read that before anything else if it does.
Known limits: the approval card does not say a field was cut (the preview has no `clipped`; the input shown does end with "…").
A cut inside foreach/parallel is not on the run page (their records keep only unconfirmed calls). The dry-run note appears wherever the
placeholder text is in a step's input, even if an event itself carried that text. A pack that declares a secret is ticked even if no
workflow uses it. Home's draft counts can lag up to 30 s. The server matches an undo's targets across runs but not a target named another way.
The approval card finds ai's warnings by the exact heading "Check before approving:" (web/approval_cautions.test.ts guards it).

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
- sh Saved/scratch/exp_c15_clean.sh (scratch, not in git) exports HEAD and runs the four walks and npm test under the build lock, about
  10 minutes: run it in the background. Change its OUT folder first so earlier evidence stays.
- The guard refuses `git pull`. All lanes share this one tree, so there is nothing to pull.
- Monitor with `read -t N <> <(:)` failed here; wait in a foreground Bash loop instead.

=== WAITS ON OTHERS ===
- core: `clipped` on an approval's preview item, and in foreach/parallel step records (asked at the top of BACKLOG.md). core had
  server/engine/engine.ts checked out when this was written.
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15).
- docs: alarm grouping, the quiet-tick line and the joined-case words, if not yet written.
- DIRECTOR (top of BACKLOG.md): ANA screen reading; per-hook "no workflow picked this up" ([CD]); the lock script's two-step take (read, not
  reproduced). A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After other lanes commit, read what changed in replies the console reads
   (git diff 197f83a..HEAD -- server/engine server/store server/http server/app.ts server/ai server/ana server/drafted.ts server/briefing.ts server/packs).
2. When core adds `clipped` to preview items: say on the approval card, before the buttons, which fields were cut (clippedFields and
   clippedLine are in web/src/60_runs.js).
3. If the ANA chat timeout recurs, find its cause from what the walk records.
4. App against the SANTO page: docs compares them (docs/guide/page-vs-app.md). Do not restyle the approved look.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
