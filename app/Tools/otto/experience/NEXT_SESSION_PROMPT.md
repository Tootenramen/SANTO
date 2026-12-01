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


=== WHERE THINGS STAND (2026-12-01, cycle 19) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (the commit message has its proof line):
- 59afd2f  "I checked" in the console (core's 2ef4344): the button and dialog on a finished run that is unconfirmed or was cut off by a
  restart; "checked" beside "not confirmed" in the lists; Home's two notes leave a checked run; the briefing rows use core's
  `unconfirmed` flag; ANA, the opened event and the run page stop asking for a check of that run; the activity words for run.checked.
  The opened event now says "Payload as SANTO reads it", names the fields SANTO copied up from "detail" (EventBridge, core's 4a9fc8c)
  and folds the stored text under "The text as stored". Before, it called the opened body "as received".
  web/long_numbers.test.ts now holds with and without core's whole-number rule.

Verified:
- Working tree before 59afd2f (c19_tree2/; it also held ai's uncommitted server/ai edit): limits_memory 255/255, run.mjs 212/212 axe 0,
  drafts 90/90, xss 21/21 pages inert, console unit 172: 171 pass, 1 fail (security's route row, not yet in then).
- Clean export of 12fc8ce (c19_final/chunk_0..5.txt): npm test's 338 files run in 6 chunks of one foreground call each
  (Saved/scratch/exp_c19_chunk.sh, 1 to 4 minutes a chunk): 1737 tests, 1733 pass, 1 skipped, 3 fail = typecheck (TypeScript is not
  installed, so NO type check ran), docs selfhost.md (the export is inside the repo) and the route row (security added it in 07b206c).
  No browser walk ran on a clean export this cycle.
- bash Tools/otto_verify.sh is refused to workers.
- f757e77  The check dialog says every role, viewers included, can read the note. Export of 9082139 plus this change
  (c19_wording/): console unit 172/172, limits_memory 255/255. Its first bundle check said STALE because the working copy of
  web/src/82_gallery.js has CRLF and the export is LF; with ui.js's CRs removed it is up to date (build_check_lf.txt).
- Three roles in Edge on a clean export of 3d44075 (c19_roles/walk.txt) 13/13: analyst and approver each record a check under
  their own name with axe 0 on the dialog; a viewer gets no button and the server refuses a viewer who calls the route.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model;
vendors (all fake, made-up keys); a real process restart (the walk simulates it); a too-large step record in a browser; the secret
dialog with a poll source in a browser; pack settings against a real pack host; real CrowdStrike; a really full or stuck queue; the
live pacing against a large install. No type check was run. quality has no mutants for this cycle's console code.
Open, cause not found: ONE drafts walk in cycle 14 timed out at the ANA chat; not seen since.
Known limits: The console offers "I checked" only on a finished run that is unconfirmed or cut off (the server accepts any finished
run). It learns that a session is an API token only when the dialog is refused. Home's notes read the 500 newest marked or failed runs,
which include checked ones, and keep a run 7 days. A briefing row that stands for others can only say the unconfirmed change may be on
one of them. The check note goes on the audit chain; task links are masked, secret values are not (the dialog warns). The line naming
fields SANTO added is missing for a stored text over 200,000 characters (the view gets only the start of it). A loop's record lists 20
marked calls and no total. The no-undo line cannot match a parallel branch to its row, so it looks at every row. The dry-run note
appears wherever the placeholder text is in a step's input. A pack that declares a secret is ticked even if no workflow uses it. Home's
draft counts can lag up to 30 s. The server matches an undo's targets across runs but not a target named another way. The approval card
finds ai's warnings by the exact heading "Check before approving:" (web/approval_cautions.test.ts guards it). A hook keeps only the
latest refusal reason, since the server started. Condition rows cannot show "or" (those stay raw text).

How to run (take the build lock first):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts tests/qa_c23_gaps.test.ts tests/qa_keep_standing.test.ts tests/qa_live_redraw_after_busy.test.ts tests/qa_run_why_tone.test.ts
  HF_E2E_NODE_MODULES=C:/Users/gusta/Desktop/HYPERFLOW/Tools/otto_dashboard/node_modules timeout 560 node web/e2e/run.mjs   (about 6 minutes)
  same variable, timeout 300 node web/e2e/drafts.mjs (about 4 min), timeout 450 node web/e2e/limits_memory.mjs (about 6 min), and
  node server/security/xss_e2e.mjs
  Scratch, not in git:
    bash Saved/scratch/exp_c19_all.sh <outdir>      one lock hold: build, the unit tests above, four walks on the working tree
    bash Saved/scratch/exp_c19_final.sh             clean export of HEAD, four walks and npm test (limit 3300 s): change its OUT folder
  A clean export needs `git -c core.autocrlf=false -c core.eol=lf archive HEAD`.

Traps:
- NEVER edit a file under web/ while a job that builds and walks is running: run.mjs refuses the stale ui.js (done this cycle).
- BEFORE committing a change under web/, run every test that reads web source, not only web/*.test.ts:
  grep -rlE '"web", "src"|web/src|"\.\.", "web"' tests server templates docs packs --include=*.test.ts
- tests/qa_run_why_tone.test.ts runs runDetail cut from "async function runDetail" to "// FR33 F4:" with fixed stubs: a new helper
  that runDetail calls goes between runDetail and that comment. tests/qa_c23_gaps.test.ts cuts ANA's lines the same way.
- The walk's restart is simulated: the first execution is still alive, and releasing its held request writes over the cut-off run.
  Check the cut-off run before isolateLetGo().
- A background command tells you when it ends. Do not add monitors on top of it.
- Never put a modified or old file into the shared tree before you hold the build lock. Swap inside the lock hold, with a trap.
- TaskStop leaves Windows processes running: list with Get-CimInstance Win32_Process, taskkill /T /F your own after reading its
  command line, list again. Other node processes running server/main.ts or otto\claude\server.mjs are not experience's.
- A before-fix test run proves nothing if the harness itself is wrong: read WHY it failed.
- A live page redraws after audit rows (400 ms after they pause, at least every 2 s). New inline input there needs data-keep + data-sig,
  any fold data-fold, and anything shown once must be in a modal or be held (web/src/34_rotate.js). A kept part keeps its old closure.
- Unit tests cut functions out of web/src by comment or function text. Rewording such a comment makes slice(a, -1) take the rest of the
  file and the test may still pass: grep for a comment before changing it, and assert the markers.
- The admin API parses long numbers exactly (bc5b181).
- A case's brief covers only runs that opened or joined it; POST /api/cases {event_id} links no run.
- The walk's fake fetcher is fetcher(url, opts): the first argument is the URL string.
- Quoted bash heredocs and non-raw Python strings eat backslashes. Write patch scripts with the Write tool.
- The guard names this worker otto-experience. Check paths out as web/src, not app/web/src. It judges a command before it runs, so check
  a file out in an earlier call than the one that stages it, and use explicit paths (no $VARS) in git add. web/ui.js needs its own
  checkout. It refuses `git checkout -- <file>`, `git pull`, and one command that both checks out and commits. Take the git lock in one
  call; add and commit in the next; release. It also refuses delegation (delegation.enabled is off).
- Other lanes hold the build lock up to 45 minutes or more. Poll every 1 s in a background command with a long limit (3600000 ms or more);
  a 600000 ms background limit kills a waiting job.
- `cd` into a scratch directory moves the whole session: use a subshell.
- The bootstrap token is retired midway through the e2e (first admin created). A modal survives a hash change. Screenshot or run axe on
  a dialog only after its fade (about 900 ms); run.mjs has axeReady for that.
- Workflows are enabled with PATCH /api/workflows/:id {enabled}. Booleans come back as 1/0.
- Native element.append(null) prints "null". A `hidden` attribute is overridden by .stack. A live role on a <ul> stops it being a list.
- .light-samples > li > span stretches: wrap a badge in a div. Text beside a warnline icon needs its own span or div with flex:1.
- With a tool connected, every hook gets that tool's drafts, even before its first event. A template fixture's `event` IS the body.

=== WAITS ON OTHERS ===
- core: the whole-number exponent rule (Saved/otto_sessions/core/integer_parked/, no longer blocked by a console test); the GuardDuty
  opener (packs' part is done, 917faa4, so core can land it); a route saying how many recent real events would start a draft without running AI steps.
- docs: the guide and the changelog line about "I checked" and the event view.
- quality: mutants for the console's check control, checked filtering and event payload.
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15).
- DIRECTOR (top of BACKLOG.md): ANA screen reading; per-hook "no workflow picked this up" ([CD]); the lock script's two-step take. A
  timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After other lanes commit, read what changed in replies the console reads
   (git diff d4de758..HEAD -- server/engine server/store server/http server/hooks server/app.ts server/ai server/ana server/briefing.ts server/packs templates).
2. When core lands the GuardDuty opener: look in a browser at the opened event (the added-fields line looks only under "detail").
3. When a server rule changes, re-read the dialog that promises it (web/dialog_claims.test.ts holds three).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
