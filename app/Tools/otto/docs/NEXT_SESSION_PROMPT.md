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

=== WHERE THINGS STAND (2026-11-30, docs cycle 18, QUEUE EMPTY at 776bfd8) ===
- The guide and changelog cover other lanes' commits through 39b9914. Landed: halt stops model calls, unconfirmed
  marks (large records, run explanation, case brief, console and ANA), queue wait, forms and long numbers, the console's
  long-number check, the CrowdStrike puller count, Statuspage escaping, paused-form wording, the gate harness, templates
  that fold case. Added: `interrupted` in troubleshooting; text comparisons are case-sensitive.
- Verified: docs.test.ts 23 pass, 0 fail (c18_test_n.txt, shared tree). npm test on a clean clone of 39b9914: 1647
  tests, 1645 pass, 1 fail (typecheck: TypeScript not installed, so types were NOT checked), 1 skipped (browser gate),
  0 todo (c18_full_b.txt). Tools/otto_verify.sh was not run (the guard has refused it for docs).
- NOT verified: the console in a browser by docs (browser results are experience's); any real vendor, model or service;
  the published page was not fetched; much behaviour was read from diffs or commit messages.
- Open, stated in the guide (BACKLOG has the owners' notes): the admin API and the public task page round long whole
  numbers (core; security agrees); a foreach or parallel step that fails partway keeps no "not confirmed" mark (core);
  run list rows carry no such flag (core); some refusals leave no audit row. Not in the guide: ../StartSANTO.ps1 has a
  hardcoded user path.
- Waits on the DIRECTOR (BACKLOG, top): the page's "No playbooks to wire by hand", "No assembly" and the demo window
  (docs, with a recommendation); core's per-tenant disk quota question.
- A table row in troubleshooting.md for `interrupted` fails docs.test (its code search misses the engine's message), so
  it is a paragraph under the table. The test was not changed.
- Traps: lock and checkout names must be otto-docs. Chain checkout && edit. `take` the git lock in its own call, commit
  with literal paths after `--` (a shell variable is refused), release, then check in. Saved/scratch/docs_run.sh <out>
  [test-name pattern] exits 0 even without the build lock: no output file means no test; leave the pattern off to run
  all 23. Run it in the foreground with DOCS_WAIT=540. To wait for another lane's commit:
  Saved/scratch/docs_waitcommit.sh <path>; for a full run's totals: docs_waitfor.sh <out>. TaskStop and an expired
  Monitor leave processes running: list and taskkill your own. `sed -i` rewrites line endings: use the Python edit
  scripts (Saved/scratch/docs_c18_edit*.py), which assert one match. Delegation is off: review your own diff.

=== WHAT TO BUILD NEXT (priority order) ===
1. `git log 39b9914..HEAD -- server web templates packs scripts evals ../otto ../index.html`; document new behaviour
   and add changelog lines.
2. When core lands the long-number or lost-mark fixes, remove the limits from: concepts.md (large numbers),
   end-user-tasks.md, api.md (runs, explain, brief), packs.md and troubleshooting.md; add changelog lines.
3. APP-6b: re-check page-vs-app and move its commit stamp (b5aa8aa) when an APP item lands or ../index.html changes.
4. If docs.test.ts fails on a walkthrough, a template or engine change altered real output: check which, then fix the
   page (or file the defect to its lane), never the test.
5. After big landings refresh the test counts from a clean clone (Saved/scratch/docs_fulltest.sh <new-dir> <out>).

=== IF THE QUEUE IS EMPTY ===
Write Saved/otto_sessions/docs/QUEUE_IDLE.json with a non-empty "examined" list: each entry {"item","why_not_actionable"}. Do not invent work.
