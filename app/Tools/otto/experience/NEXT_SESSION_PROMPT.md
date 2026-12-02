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


=== WHERE THINGS STAND (2026-12-01, cycle 20) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty again (Saved/otto_sessions/experience/QUEUE_IDLE.json).
NO REAL ADDRESS, MACHINE PATH, ACCOUNT NAME OR TOKEN goes into a commit, a commit message, BACKLOG.md or this file (the repository is said to be public; security's note at the top of BACKLOG.md). Write paths relative to app/, or as <the dashboard's node_modules>.

Landed this cycle (the commit message has its proof line):
- ba29537  the opened event names all four fields SANTO added to a GuardDuty finding and says "account" is not what the sender wrote (quality's defect); a draft says how many of the hook's recent events its start condition matches (core's 9067e83: updated in place, repeated in the turn-on dialog, never a reason for "Show the update"); a template's value guard ("str(x) == x && trim(x) != ''") reads "x is text that is not blank" in the lists of what runs next; a failed step with input_invalid says the call was not sent.
- 0bc6c65, fe444a4  the opened event answers "Why did a workflow not start for this event?" (core's IDEA 3: GET /api/events/:id/explain). The server judges the workflow as it is NOW, so a "Started" for a workflow with no run on the event is not repeated; hook ids are shown as names.
- 5b680b7, a14e522, d52ea73  characters drawn as nothing are shown as [U+....] in every text on screen (security's ask): zero width space, soft hyphen, word joiner, direction marks, byte order mark, tag characters, and variation selectors or joiners beside a Latin letter or digit. Keycaps, an emoji followed by a letter, flags and ideograph variants are left alone. More than 8 in a row are counted. d4282e8 fixed a freeze security found in the first version (looking ahead inside a run: 29 s on 100,000 joiners); d52ea73 fixed a stack overflow of the same pattern on millions (found by reading ai's 24f1c8a).
- 2bb776b  the case brief on screen no longer starts with a literal ###; its approval-answer and rollback lines (ai's 261e3eb) were seen in Edge after a real approval and rollback.

Verified:
- Clean CLONE of d9853d3 (Saved/otto_sessions/experience/c20_final/): all four walks (run 212/212 axe 0, limits 263/263, drafts 97/97, xss 21/21 pages inert) and npm test 1805 tests: 1803 pass, 1 skipped, 1 fail = typecheck (TypeScript is not installed, so NO type check ran). The clone is made in the temp folder: Saved/scratch/exp_c20_final.sh (limit about 55 min; it takes the build lock).
- After that, on the working tree (other lanes' uncommitted work in it): a14e522 (c20_tree10/) console unit 187/187 and all four walks green; d52ea73 (c20_tree11/) console unit 188/188, run 212/212, drafts 97/97, xss 21/21, but the limits walk showed all 263 checks PASS and was then ended by its own 450 s limit on a machine at 100% CPU. Its rerun with a 900 s limit then ran GREEN 263/263 (Saved/otto_sessions/experience/c20_tree13/, web unit 167/167 beside it), so d52ea73 is verified on the working tree.
- bash Tools/otto_lock.sh is how locks are taken; quality's mutation runs hold the build lock for up to 100 minutes, so a walk may wait. Poll in a script with a limit of 6000 s or more.
- bash Tools/otto_verify.sh is refused to workers.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model; vendors (all fake, made-up keys; the GuardDuty and CloudTrail layouts are from search extracts); a real process restart; a too-large step record in a browser; pack settings against a real pack host; a really full or stuck queue; the live pacing against a large install; ai's new "steps that can run unasked" note on a draft (rendered by the generic notes list, never seen). No type check was run. quality has no mutants for this cycle's console code (BACKLOG.md says so).
Known limits (new this cycle): the draft count reads only the start condition: rate limits, dropped repeats and skipped steps are not counted (the card says so). The why-not view lists every workflow with no run on the event, this hook's first, and reads each as it is now. Look-alike letters from other alphabets, control characters other than the listed ones, and variation selectors after non-Latin letters are not marked on screen (ai's server text warns about mixed alphabets in an approval's rationale). The plain words for a guard only cover the exact forms the templates use; "!(trim(x) == '')" is left as written. A run of unseen characters over 4096 is marked in chunks of 4096.
Older limits: The console offers "I checked" only on a finished run that is unconfirmed or cut off. It learns that a session is an API token only when the dialog is refused. Home's notes read the 500 newest marked or failed runs and keep a run 7 days. A briefing row that stands for others can only say the unconfirmed change may be on one of them. The check note goes on the audit chain (secret values are not masked; the dialog warns). The line naming fields SANTO added is missing for a stored text over 200,000 characters. A loop's record lists 20 marked calls and no total. The no-undo line cannot match a parallel branch to its row. The dry-run note appears wherever the placeholder text is in a step's input. A pack that declares a secret is ticked even if no workflow uses it. Home's draft counts can lag up to 30 s. The approval card finds ai's warnings by the exact heading "Check before approving:" (web/approval_cautions.test.ts guards it). A hook keeps only the latest refusal reason since the server started. Condition rows cannot show "or".

How to run (take the build lock first; HF_E2E_NODE_MODULES is the folder that holds playwright-core and axe-core, set it to yours):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts tests/qa_c23_gaps.test.ts tests/qa_keep_standing.test.ts tests/qa_live_redraw_after_busy.test.ts tests/qa_run_why_tone.test.ts
  HF_E2E_NODE_MODULES=<dir> timeout 560 node web/e2e/run.mjs   (about 6 minutes; on a busy machine give the limits walk 900)
  same variable, timeout 300 node web/e2e/drafts.mjs (about 6 min), timeout 900 node web/e2e/limits_memory.mjs (about 6 min), and node server/security/xss_e2e.mjs
  Scratch, not in git (Saved/scratch/):
    exp_c19_all.sh <outdir>     one lock hold: build, the unit tests above, four walks on the working tree (waits up to 50 min for the lock)
    exp_c20_limits.sh <outdir>  one lock hold: build, web unit tests, the limits walk with a 900 s limit
    exp_c20_final.sh            clean CLONE of HEAD in the temp folder, four walks and npm test: change its OUT folder
  The patch scripts exp_c20_patch*.py show how files were edited (they write LF and keep CRLF where it was).

Traps:
- NEVER edit a file under web/ while a job that builds and walks is running: run.mjs refuses the stale ui.js. A job that is still WAITING for the lock reads files only after it gets it, so a small edit then is safe, but check.
- A new check in a walk: pick a variable name that is not used earlier in the same function (limits_memory.mjs is one long function; "whySaid" and "kept" were taken twice this cycle). Run node --check on it.
- A walk's text() helper takes the FIRST match and returns "" when it is hidden or there are several: for a drawer use page.locator(".drawer").first().textContent().
- BEFORE committing a change under web/, run every test that reads web source, not only web/*.test.ts:
  grep -rlE '"web", "src"|web/src|"\.\.", "web"' tests server templates docs packs --include=*.test.ts   (and tests/mutants.test.ts: it reports a stale mutant of quality's when a line it points at changes)
- Unit tests cut functions out of web/src by comment or function text: web/consequences.test.ts (00_core.js from "const span = " to "function add("), plain_when.test.ts, draft_recent.test.ts, why_not.test.ts, event_payload.test.ts, brief_screen.test.ts, failure_words.test.ts, tests/qa_run_why_tone.test.ts (runDetail to "// FR33 F4:"), tests/qa_c23_gaps.test.ts. Rewording such a comment can make slice(a, -1) take the rest of the file: grep for it first and assert the markers.
- A regex that sender text can reach must be linear AND must not overflow the stack: with the u flag, a "+" or "{n,}" over millions of characters throws RangeError. Bound the repeat, and time it on 200,000 characters (see web/consequences.test.ts).
- A running job on Windows: TaskStop leaves processes behind. Look with Get-CimInstance Win32_Process, taskkill /T /F your own after reading its command line, look again. Other node processes running server/main.ts or otto\claude\server.mjs are not experience's.
- The walk's restart is simulated: the first execution is still alive, and releasing its held request writes over the cut-off run. Check the cut-off run before isolateLetGo().
- A background command tells you when it ends. Do not add monitors on top of it; a foreground loop that waits for a line in the job's log is fine (limit 600000 ms per call).
- A before-fix test run proves nothing if the harness itself is wrong: read WHY it failed.
- A live page redraws after audit rows (400 ms after they pause, at least every 2 s). New inline input there needs data-keep + data-sig, any fold data-fold, and anything shown once must be in a modal or be held (web/src/34_rotate.js). A kept part keeps its old closure. A count that moves with new events is updated in place (31_drafts.js), never put into saying().
- The admin API parses long numbers exactly. A case's brief covers only runs that opened or joined it; POST /api/cases {event_id} links no run (app.cases.create makes one in a test).
- The walk's fake fetcher is fetcher(url, opts): the first argument is the URL string. POST /api/workflows saves a workflow SWITCHED ON; PATCH {enabled:false} switches it off.
- Quoted bash heredocs inside a tool call can fail to parse when they hold a quote and a backtick: write patch scripts and tests with the Write tool, then run them.
- The guard names this worker otto-experience. Check paths out as web/src, not app/web/src. web/ui.js needs its own checkout. It refuses `git checkout -- <file>`, `git pull`, and a command that both checks out and commits, and it names git add if the git lock is held by another lane: take the git lock in a loop (up to 5 minutes), add and commit in the next call, release at once. It also refuses delegation.
- The bootstrap token is retired midway through the e2e (first admin created). A modal survives a hash change. Screenshot or run axe on a dialog only after its fade (about 900 ms); run.mjs has axeReady for that.
- Native element.append(null) prints "null". A `hidden` attribute is overridden by .stack. A live role on a <ul> stops it being a list. .light-samples > li > span stretches: wrap a badge in a div. Text beside a warnline icon needs its own span or div with flex:1.
- With a tool connected, every hook gets that tool's drafts, even before its first event. A template fixture's `event` IS the body.

=== WAITS ON OTHERS ===
- core: nothing owed to experience. Its idea 5 (the same count for an installed, switched-off workflow) waited for experience to show the draft's; that is now shown, so it can be built.
- docs: the guide for the characters marked on screen, the why-not view and the plain words for a guard (BACKLOG.md has the ask).
- quality: mutants for the console's check control, checked filtering, event payload and every change listed above.
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15).
- DIRECTOR (top of BACKLOG.md): the push script and the public repository (security, docs); ANA screen reading; per-hook "no workflow picked this up" ([CD]); the lock script's two-step take. A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask at the top of BACKLOG.md. After other lanes commit, read what changed in replies the console reads (git diff d9853d3..HEAD -- server/engine server/store server/http server/hooks server/app.ts server/ai server/ana server/briefing.ts server/packs templates).
2. Look in a browser at ai's new note on a draft ("steps that can run unasked", server/ai/author.ts, 349dfd1) once a model or the offline drafter makes one.
3. When a server rule changes, re-read the dialog that promises it (web/dialog_claims.test.ts holds three).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
The file also needs a non-empty "examined" list, one entry per backlog item you looked at, each with "item" (the item by name) and "why_not_actionable" (one sentence). The stop hook rejects an idle declaration without them.
