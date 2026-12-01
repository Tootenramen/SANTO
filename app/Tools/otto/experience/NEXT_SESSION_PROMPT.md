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


=== WHERE THINGS STAND (2026-11-30, cycle 17) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty again (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (each commit message has its proof line):
- 8714ca1  Turning off a PAUSED hook's form no longer says the hook stays on; paused or on is read when the button is pressed. These
  words are in a unit test only, not a browser run.
- 6973e81  The queue line says how long the run next in line had waited when the page read it (run.mjs checks it with a simulated reply).
- 1c39e23  A call its reply did not confirm: the Why box was green, "Changes with no undo" said the step had changed something, and a
  loop named the action 20 times (now once, "at least 20 calls"). ai's b410d09 and e4ebfae seen in Edge.
- 134f5b5  ANA's account of a run no longer says only "succeeded" for such a step; a failed loop or parallel step says earlier calls may
  have gone out. 1c39e23 had reworded a comment two tests cut the source on, so they read to the end of the file and still passed;
  restored here. web/run_caveats.test.ts asserts its own markers; the two older tests still do not.
- 169676e, 2249c7a  A long whole number typed in the console arrived as another one. The approval form refuses it, a table value keeps
  its digits as text, an action field keeps the text and warns (saving accepts it; the run stops before sending). Also an axe fault:
  role=alert on the approval card's error ul.
- 15e782f  My own fault from 169676e, found by reading the diff, then measured: the check threw on a 10 MB string and took 13 to 17 s on
  an unclosed string with 80,000 escaped quotes, which any sender could send. One pass by hand now.
  A pattern that runs on a sender's text gets a cost test before it is committed.

Verified on a clean export of 15e782f (Saved/otto_sessions/experience/c17_final/): build check ok, run.mjs 212/212 axe 0, limits_memory
185/185, drafts 90/90, xss_e2e 21/21, npm test 1630: 1627 pass, 1 skipped, 2 fail. The two: typecheck (TypeScript is not installed, so
NO type check ran) and docs selfhost.md (the export is inside the repo; 1/1 in the real tree, c17_selfhost.txt). Only docs files changed
after 15e782f when this was written. bash Tools/otto_verify.sh is refused to workers.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model;
vendors (all fake, made-up keys; Slack's {} reply is a stand-in); a real process restart (cut-off tested by calling recover() in the same
process); a too-large step record in a browser (the console functions read the real engine's in web/unconfirmed.test.ts); the secret
dialog with a poll source in a browser; pack settings against a real pack host (its long-number refusal is not in a test of the dialog);
real CrowdStrike; a really full or stuck queue.
Open, cause not found: ONE drafts walk in cycle 14 timed out at the ANA chat; not seen since (90/90). drafts.mjs records address, screen
text and dialog count if it does. Read that first if it does.
Known limits: Runs and Home show a run with an unconfirmed call as plain "succeeded" (the list rows carry no step records; core asked).
A loop's record lists 20 marked calls and no total. The no-undo line cannot match a parallel branch to its row, so it looks at every
row. The cut-off note looks at the 500 newest failed runs and stays 7 days. The dry-run note appears wherever the placeholder text is in
a step's input. A pack that declares a secret is ticked even if no workflow uses it. Home's draft counts can lag up to 30 s. The server
matches an undo's targets across runs but not a target named another way. The approval card finds ai's warnings by the exact heading
"Check before approving:" (web/approval_cautions.test.ts guards it). A hook keeps only the latest refusal reason, since the server
started, and anyone who can reach the address can add to the count.

How to run (take the build lock first):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts
  HF_E2E_NODE_MODULES=C:/Users/gusta/Desktop/HYPERFLOW/Tools/otto_dashboard/node_modules timeout 560 node web/e2e/run.mjs   (about 6 minutes)
  same variable, timeout 300 node web/e2e/drafts.mjs (about 4 min), timeout 450 node web/e2e/limits_memory.mjs (about 3 min), and
  node server/security/xss_e2e.mjs
  Scratch, not in git: sh Saved/scratch/exp_c17_final.sh exports HEAD and runs all of it under the build lock, about 13 minutes: run it in
  the background and change its OUT folder first. sh Saved/scratch/exp_c17_walk.sh <out.txt> <walk.mjs> <seconds> waits for the lock,
  builds, runs one walk and releases.
  A clean export needs `git -c core.autocrlf=false -c core.eol=lf archive HEAD`.

Traps:
- A live page redraws about 400 ms after every audit row. Any new inline input there needs data-keep + data-sig, any fold data-fold, and
  anything shown once must be in a modal or be held (web/src/34_rotate.js). A kept part keeps its old closure: read changing state when
  the button is pressed.
- Unit tests cut functions out of web/src by comment or function text. Rewording such a comment makes slice(a, -1) take the rest of the
  file and the test may still pass: grep web/*.test.ts and tests/ for a comment before changing it, and assert the markers.
- The admin API reads bodies with plain JSON.parse: a bare number past 2^53 is rounded. The console sends such digits only as text.
- A case's brief covers only runs that opened or joined it (a `case` step); POST /api/cases {event_id} links no run.
- PagerDuty has no accepted_when. slack.post_message does (output.ok == true), and every one of its inputs has a length limit.
- The walk's fake fetcher is fetcher(url, opts): the first argument is the URL string. pagerduty.trigger requires summary, source,
  severity and dedup_key.
- Quoted bash heredocs and non-raw Python strings eat backslashes, and one heredoc with TypeScript in it did not parse at all. Write
  patch scripts and tests with the Write tool.
- The guard names this worker otto-experience; other names are refused. It judges a command before it runs, so check a file out in an
  earlier call than the one that stages it. web/ui.js needs its own checkout to be committed.
- Never trust an old lock-output file: set a flag inside the wait loop. Other lanes hold the build lock for up to 25 minutes in short
  bursts: poll every 1 to 2 s, in a background command if it may pass 10 minutes. Do not build without it.
- `cd` into a scratch directory moves the whole session: use a subshell.
- The bootstrap token is retired midway through the e2e (first admin created): later checks use the signed-in page or its token.
- A modal survives a hash change; reload or press Escape. Screenshot or run axe on a dialog only after its fade (about 900 ms).
- A check that forces 500s removes only those entries from consoleErrors.
- Workflows are enabled with PATCH /api/workflows/:id {enabled}. Booleans come back as 1/0.
- Native element.append(null) prints "null"; use add() or "". A `hidden` attribute is overridden by .stack: use a plain wrapping div.
  A live role on a <ul> stops it being a list: put the role on a wrapper.
- .light-samples > li > span stretches: wrap a badge in a div. Text beside a warnline icon needs its own span or div with flex:1.
- Do not rebuild or edit web/ while a browser run is queued or running.
- With a tool connected, every hook gets that tool's drafts, even before its first event. Check "nothing drafted" on a second, empty install.
- A template fixture's `event` IS the body. render() is inside ui.js's closure: a walk dispatches a HashChangeEvent instead.
- The guard refuses `git checkout -- <file>`, `git pull`, one command that both checks out and commits, and locks under another name.
  Take the git lock in one call; add and commit in the next with explicit file paths; release in that call. A checkout shows STALE after
  90 min. Other lanes leave uncommitted files in the shared tree.
- TaskStop leaves Windows processes running (seen again this cycle): list with Get-CimInstance Win32_Process, taskkill /T /F your own,
  list again.
- run.mjs waits for fades before axe (axeReady); call it before any new axe check.

=== WAITS ON OTHERS ===
- core: a per-run "not confirmed" flag on GET /api/runs; a loop or parallel step that fails keeping its marks (quality's ask; the
  console's "not listed here" line in 60_runs.js partwayLine then needs its condition re-read); a route + audit row for "a person checked
  this run"; the public task and form page's Number() (quality's ask); admin.ts's plain JSON.parse of request bodies; with ai, a route
  saying how many recent real events would start a draft.
- quality: no mutants yet on queueWait, noUndoLine's doubt, counted, anaStepLine, partwayLine, roundsAway or the paused form words.
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15).
- DIRECTOR (top of BACKLOG.md): ANA screen reading; per-hook "no workflow picked this up" ([CD]); the lock script's two-step take (read,
  not reproduced). A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After other lanes commit, read what changed in replies the console reads
   (git diff 15e782f..HEAD -- server/engine server/store server/http server/app.ts server/ai server/ana server/drafted.ts server/briefing.ts server/packs templates).
   packs had uncommitted template changes in the tree when this cycle ended: read them once they land.
2. When core or ai land an item under WAITS ON OTHERS, build its console side (a Runs mark and filter for "not confirmed" first).
3. When a server rule changes, re-read the dialog that promises it (web/dialog_claims.test.ts holds three).
4. If the ANA chat timeout recurs, find its cause from what the walk records.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
