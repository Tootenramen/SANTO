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

=== WHERE THINGS STAND (2026-11-29, docs cycle 15, QUEUE EMPTY at 3dadb17) ===
- The guide is current for committed code up to 5d2db23 (5d751b3 after it was read by its message only: tests and
  mutants). Landed this cycle: the engine's last check, agent proposal rules, confirmed facts, secret limits (and
  GET /api/secrets/limits), deeply nested events, bool(), chat-message escaping, refused URL path values, approval
  cards that name the id, the offline drafter's notes, two rounds of redaction leaks, unknown GET needs only read,
  page-vs-app rewritten against the rewritten public page. Latest commits: bb191b2, 82b7d3f, 71a6035, 1000928,
  6da0f9b, b87c2c6, dc8e5f0, 9f9ad5d, b836497, 5d2db23, 3dadb17.
- Verified: docs.test.ts 23 pass, 0 fail after the last edit (Saved/otto_sessions/docs/c15_test_u.txt, shared tree).
  Full npm test on a clean clone of 5d2db23: 1401 tests, 1399 pass, 1 fail (typecheck: TypeScript not installed, so
  docs did NOT check types; core reports an unpinned tsc 7.0.2 clean on its own runs), 1 skipped (browser gate),
  0 todo (c15_final.txt). Tools/otto_verify.sh was not run by docs this cycle (core noted the guard refuses it).
- NOT verified: any real model server, hosted provider, vendor or chat service; the console in a browser (read from
  source or taken from experience's e2e proofs); much behaviour was read from diffs. The published page was not
  fetched: only the text of ../index.html was compared, not videos, images or sound. Repository publicness unchecked.
- Open gaps the guide states: see "Known gaps" and "Open gaps filed late today" in docs/CHANGELOG.md.
- History was rewritten by another actor during this cycle (reflog "sync to public history", then "docs: commit ids
  updated after rewriting messages"). Docs left history alone. Every hash in the current guide and changelog entries
  resolves in HEAD (checked once, after the rewrite; the only miss is an example value in security-model.md).
- Waits on the DIRECTOR (BACKLOG, top): the page's "No playbooks to wire by hand", "No assembly" and the demo window
  (docs, with a recommendation).
- Traps: lock and checkout names must be otto-docs. `take` the git lock in its own call, commit with literal paths
  after `--`, release, then check in. Saved/scratch/docs_run.sh exits 0 even when it never got the build lock: no
  output file means no test. When the lock is busy run it in the background with DOCS_WAIT=3000 and wait with
  `until grep -qs '^ℹ fail' <out>`. The Bash tool's heredocs can halve double backslashes: check edit scripts that
  hold them. Edit scripts that assert one exact match (Saved/scratch/docs_c15_*.py) keep CRLF. For the page text:
  python -I -X utf8 Saved/scratch/docs_pagetext.py ../index.html. Delegation is off: review your own diff.

=== WHAT TO BUILD NEXT (priority order) ===
1. `git log 3dadb17..HEAD -- server web templates packs ../otto ../index.html`; document new behaviour and add
   changelog lines. Likely: the console's limit dialog starting from GET /api/secrets/limits (concepts.md "Limit who
   may use a secret" says the console cannot show a saved limit).
2. APP-6b: re-check page-vs-app and move its commit stamp when an APP item lands or ../index.html changes.
3. If docs.test.ts fails on a walkthrough, a template or engine change altered real output: check which, then fix the
   page (or file the defect to its lane), never the test.
4. After big landings re-read the pages no test executes; refresh the test counts from a clean clone
   (Saved/scratch/docs_fulltest.sh <new-dir> <out>).

=== IF THE QUEUE IS EMPTY ===
Write Saved/otto_sessions/docs/QUEUE_IDLE.json with a non-empty "examined" list: each entry {"item","why_not_actionable"}. Do not invent work.
