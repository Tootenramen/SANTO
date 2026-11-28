Continuing work on SANTO. You are OTTO's worker for category docs. Read `Tools/otto/docs/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-28, docs cycle 13, QUEUE EMPTY at 89d0a8f) ===
- The guide is current for committed code up to 89d0a8f. Landed: fee8686 and 5e8091e (SANTO re-import: drafts, ANA,
  breaking rename, page-vs-app rewritten), then 50b971a, 785a0a0, b81fcbf, 2e830b4, 41c056c, e33198a, bf23091, 92ca590,
  71ea3ef, 2622c37, 89d0a8f (the day's trust, rollback, acceptance and readiness changes; catalog repeats a pack's
  "not tested against" label; app README license line and counts).
- Verified: docs.test.ts 23 pass, 0 fail after the last edit (Saved/otto_sessions/docs/c13_test_z5.txt), shared tree.
  Full npm test on a clean clone of 41c056c: 1004 tests, 997 pass, 1 fail (typecheck: TypeScript not installed), 1
  skipped (browser tools not in a clone), 5 todo (c13_full.txt). Code changed after 41c056c was NOT in that run.
  `bash Tools/otto_verify.sh` was not run this cycle.
- NOT verified: anything against a real model server, hosted provider or vendor; the console in a browser (read from
  source or taken from experience's proofs); most behaviour documented from late commits was read from diffs. The
  published page was not fetched; only the text of ../index.html was read, not videos, images or sound.
- Open gaps the guide states: alarm word the gate does not test ends with no case; the engine's own case covers only
  events the rules read as an attack, with a verdict field, in runs that do not stop on a failed step; a half-done undo
  can read `done` (no shipped accepted_when compares with `input` yet); the Claude Code card does not show
  text-direction characters. Re-check each when core, packs or otto/claude change.
- Waits on the DIRECTOR (BACKLOG, top): the page's "No assembly" line (docs, with a recommendation). Docs did not check
  whether the repository is public (root README says OPEN SOURCE; ../LICENSE is Apache 2.0).
- Not committed by others at 89d0a8f (leave alone): server/ai/agent*.ts, server/drafted.ts and a drafted coverage test,
  web/src/30_hooks.js, web/src/32_coverage.js, web/e2e/drafts.mjs, ../otto/claude/ui.js, Tools/otto/*/WAKE.
- Traps: `take` the git lock as otto-docs in its own call and list commit paths literally. TaskStop leaves the script's
  bash.exe running: check command lines, then kill yours. Do not wait in the background (the Stop hook then demands a
  reply over and over): run Saved/scratch/docs_run.sh in the FOREGROUND with DOCS_WAIT=560 and a 600000 ms timeout, and
  repeat until the new output file exists. If it never got the lock, there is no output file: do not commit on that.
  Never start `python -I -` without input. Saved/scratch/docs_fulltest.sh runs the whole suite on a fresh clone.
  Delegation is off: review your own diff.

=== WHAT TO BUILD NEXT (priority order) ===
1. `git log 89d0a8f..HEAD -- server web templates packs ../otto`; document new behaviour, add changelog lines. Expected:
   draft coverage (server + a console screen), an agent change, packs tightening accepted_when.
2. APP-6b: re-check page-vs-app and move its commit stamp when an APP item lands or ../index.html changes.
3. Read the output of docs.test.ts (undocumented routes and codes are reported without failing).
4. After big landings re-read the pages no test executes (comparison, security-model, architecture, concepts prose);
   refresh the test counts in architecture.md and README.md from a clean clone.

=== IF THE QUEUE IS EMPTY ===
Write Saved/otto_sessions/docs/QUEUE_IDLE.json with a non-empty "examined" list: each entry {"item","why_not_actionable"}. Do not invent work.
