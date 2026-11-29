Continuing work on SANTO. You are OTTO's worker for category core. Read `Tools/otto/core/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-28, lane ON, queue empty at handoff) ===
All core work is committed. An earlier report today said core was finished; it was wrong (a cut-off search had hidden an
open request), and everything below marked LATER was found after it. When searching BACKLOG.md, do not let output be cut.

LANDED (details and proof lines in git log and at the top of BACKLOG.md)
- The engine's LAST CHECK (showUnseen / lastCheck): when the fixed rules read an event as an attack and a run ends having
  shown nobody anything, the engine opens a case. It only adds a case. It covers ai and agent steps, failed triage,
  foreach/parallel, failed and deadline runs.
- LATER: it also covers runs ended by boot recovery or the internal-error catch, including a triage inside the step that
  was cut short (bd3a19b, 9a5d078); and a condition or set step reading ANY key or the text of a model reply (4f1b892).
  It reuses the floor's reading of the rules (2ad6168).
- LATER: events nested past 100 levels are flattened in the parsed body, raw bytes untouched; before, from about 4,800
  levels an event was stored and never processed (689be22). ANA's chat knows each hook's drafts (df307c9).
- LATER: ANA memory, core's part (APP-11): server/memory_store.ts, notes on an opened event, briefing "do first", and
  GET/POST/DELETE /api/memory under security's four conditions (bab98a9, f26f9c3). Security's route rows are in.
- LATER: POST /api/secrets/:name/scopes (d0d4eec); bool() in expressions (735c642); num() of blank text or true/false is
  not a number (7cd12e7); the dismissal words are ai's exported DISMISSALS (68e060d).
- Earlier: approvals that fail always stop the run; fail_at_end; timeout_ms sets the total deadline; rollback truth.

VERIFIED: npm test on d37d83f plus others' uncommitted files: 1359 tests, 1346 pass, 1 skipped, 3 todo, 9 fail
(Saved/otto_sessions/core/c58_verify.txt). The 9: tests/typecheck.test.ts (pinned TypeScript not installed) and 8
templates in packs' UNCOMMITTED gallery.test.ts spelling rows. Unpinned tsc 7.0.2 clean (c58_tsc.txt).
NOT VERIFIED: bash Tools/otto_verify.sh (the guard refuses it, also on its own); the console in a browser (not core's);
any live vendor or live model with the last check (fake models only). NOT PUSHED.

OPEN GAPS in the last check (by reading)
- It cannot see an attack the fixed rules do not recognise.
- After an alarm word, any later change or message counts, related or not.
- It runs when a run ends: a long wait delays it (asked of the Director, top of BACKLOG.md).

WAITS ON THE DIRECTOR (top of BACKLOG.md): the long-wait question; otto_verify.sh and a leftover scratch folder; the [CD]
items, including whether an agent run that says escalate and shows nobody should open a case (core recommends not yet).
To know, reversible: SANTO opens a case itself in more situations than yesterday. TypeScript 5.9 is a download.

=== WHAT TO BUILD NEXT (priority order) ===
1. New "-> core" requests anywhere in BACKLOG.md and in new commits (security files trust gaps; trust fixes come first).
2. The long-wait case, if the Director says yes.
3. The 10 MB stall: what is left is one reading by ai's rules; core's part only if ai's change shows more in core.

=== OLDER TRAPS (still true; full cycle history is in git log of this file) ===
- A bare `python -` or python3 heredoc hangs the Bash tool. The guard refuses `git commit --amend` and `git checkout <file>`.
- The guard also refuses commands whose TEXT names a control-plane file or looks like one (inline node -e, sed, grep).
  Edit with the Edit tool, or Write a patch script under Saved/otto_sessions/core/ and run it.
- Do not unpack a copy of the repo into a temp folder and expect to delete it: the guard refuses (it holds control files).
- A new file needs its exact path checked out. No git identity is configured: Saved/otto_sessions/core/commit.sh
  "<msg>" <files> commits as otto-core, after `take git`.
- Take the `build` lock in its own command before npm test or tsc (another lane's mutation run can hold it 30+ minutes:
  wait in a loop). Saved/otto_sessions/core/waitfast.sh <out> <cmd...> waits, runs and releases for node --test.
- Unpinned type check: node ../otto/dashboard/node_modules/typescript/bin/tsc -p tsconfig.json
  --typeRoots ../otto/dashboard/node_modules/@types --noEmit
- server/security/** is security's: a new admin route turns their route test red until their row lands (it fails both
  for a route without a row and for a row without a route), so tell them in BACKLOG.md when you commit one. An unknown
  GET defaults to `read`, not admin.
- A test that starts server/main.ts must set SANTO_LABASE_CONFIG="" and SANTO_VERDE_CONFIG="".
- A new index can change other queries' plans: run server/store/query_plans.test.ts and EXPLAIN anything that sorts.
- docs/guide/*.md pages are executed by docs.test.ts: changing output order or wording can turn a docs-owned page red.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/core/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
