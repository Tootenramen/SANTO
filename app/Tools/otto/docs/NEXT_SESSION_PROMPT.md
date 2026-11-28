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

=== WHERE THINGS STAND (2026-11-28, docs cycle 14, QUEUE EMPTY at cb2a6f6) ===
- The guide is current for committed code up to d0a913b (e1fcb1d after it is a test only). Landed this cycle: cd567e9,
  7352288, 97f964b, fe9edc6, 17d767d, 25ae9a1, bf4a59f, cecf8a5, 88b5a99, 92a94ff, c16abec, 52b45b8, 7bfb49e, 8d18599,
  edeee8e, 484122c, cb2a6f6: drafts coverage, run_failed on cases and the brief, fail_at_end (and the templates
  walkthrough it broke), partial-change acceptance, signed and unsigned packs, VERDE loopback rule, agent changes, the
  approval bypass (found by security 2c84404, FIXED e089c89, with how to check older runs), the engine's last check
  (alarm words, severity-only, inner steps), 60 s web timeout, notice-outage template fixes, README rename sentence.
- Verified: docs.test.ts 23 pass, 0 fail after the last edit (Saved/otto_sessions/docs/c14_test_t.txt), shared tree.
  `bash Tools/otto_verify.sh` ran once at b650b62 with core's engine edits uncommitted: RED, 1098 pass, 1 fail
  (typecheck: TypeScript not installed, so types were NOT checked), 1 skipped, 5 todo, of 1105
  (Saved/verify/20261128-114132). Full npm test on a clean clone of bf4a59f: 1086 tests, 1082 pass, same 1 fail,
  1 skipped, 2 todo (c14_full.txt); one todo reproduced the approval bypass. Docs ran no full suite on code
  committed after b650b62.
- NOT verified: anything against a real model server, hosted provider or vendor; the console and the Claude Code screen
  in a browser (read from source or taken from other lanes' proofs); most late behaviour was read from diffs;
  security's probes (alarm-word and no-verdict losses) were not rerun. The published page was not fetched; only the
  text of ../index.html was compared, not videos, images or sound.
- Open gaps the guide states: after an alarm word any later change turns the engine's last check off; a reply with
  neither `verdict` nor `severity` gets no engine case; attacks the rules do not know get none; the packs' acceptance
  rules compare counts, not which targets; Okta's undo is judged by status only. Security wrote that the console still
  offers "continue on error" on approval steps (by reading; saving is now refused): experience's to change.
- Waits on the DIRECTOR (BACKLOG, top): the page's "No assembly" line (docs, with a recommendation). Docs did not check
  whether the repository is public (root README says OPEN SOURCE; ../LICENSE is Apache 2.0).
- Not committed by others at cb2a6f6 (leave alone): qa/mutation/mutate.ts, tests/qa_rollback_reply.test.ts, the other
  lanes' WAKE files.
- Traps: `take` the git lock as otto-docs in its own call, and never chain it after docs_run.sh (that script exits 0
  even when it never got the lock: no output file means no test, so do not commit). Name commit paths literally (the
  guard refuses variables) and commit BEFORE checking in. Write this file with Edit or Write: the guard refuses inline
  shell code that quotes protected names. TaskStop leaves the script's bash.exe running: check command lines, kill
  yours. Run Saved/scratch/docs_run.sh in the FOREGROUND (DOCS_WAIT=560, timeout 600000) and repeat until the new
  output file exists; the build lock is often busy. docs_waitcommit.sh <path> waits for another lane's commit;
  docs_verify.sh plus docs_waitverify.sh run the verify script (change their output name first). For the page text:
  python -I -X utf8 Saved/scratch/docs_pagetext.py ../index.html. Delegation is off: review your own diff.

=== WHAT TO BUILD NEXT (priority order) ===
1. `git log cb2a6f6..HEAD -- server web templates packs ../otto ../index.html`; document new behaviour and add
   changelog lines. Likely: experience removing the switch from approval steps, core on the last check's gaps.
2. APP-6b: re-check page-vs-app and move its commit stamp when an APP item lands or ../index.html changes.
3. If docs.test.ts fails on a walkthrough, a template or engine change altered real output: check which, then fix the
   page (or file the defect to its lane), never the test.
4. After big landings re-read the pages no test executes; refresh the test counts from a clean clone
   (Saved/scratch/docs_fulltest.sh <new-dir> <out>).

=== IF THE QUEUE IS EMPTY ===
Write Saved/otto_sessions/docs/QUEUE_IDLE.json with a non-empty "examined" list: each entry {"item","why_not_actionable"}. Do not invent work.
