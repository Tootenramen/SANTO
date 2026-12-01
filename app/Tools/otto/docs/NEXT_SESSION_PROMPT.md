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

=== WHERE THINGS STAND (2026-12-01, docs cycle 20, QUEUE EMPTY at 8a5f575) ===
- The guide and changelog cover other lanes' commits through 8f0603d (docs commits 521933f, ecdb632, 5d73238, 8a5f575).
  Landed: "I checked" (route, fields, briefing `unconfirmed`, console button, note readable by every role); the
  EventBridge CloudTrail opener (concepts "Events", troubleshooting); the case brief's new lines, the report's
  `NO REPORT`, the cut agent record; `.0` long numbers; the GitHub content type and X-Hub-Signature; the Snyk lab; the
  nine templates that could send a change with an empty target (changelog warns that installed copies keep old steps).
- Verified: docs.test.ts 23/23 (Saved/otto_sessions/docs/c20_docs_e.txt). npm test on a clean clone of 81d2ee2: 1748
  tests, 1746 pass, 1 skipped, 1 fail = typecheck, TypeScript not installed, so types were NOT checked
  (c20_full_a.txt). 8f0603d came after that run; packs reports 1758 of 1760 on a clean clone with those files (docs did
  not rerun the whole suite). Tools/otto_verify.sh was not run (the guard has refused it for docs before).
- packs also reports that an unpinned tsc finds 1 error in server/ai/records.test.ts (their ask is to ai).
- NOT verified: the console in a browser by docs (browser results are experience's); any real vendor, AWS account,
  model or service; the published page was not fetched; much behaviour was read from diffs, code or commit messages
  (the guide says so where it matters).
- One slip this cycle: the first docs pages were edited before they were checked out (a command that failed to parse
  took the checkout with it). Nobody else held them; they were checked out before the commit.
- Open, stated in the guide: runs stored before the `unconfirmed` field read false; numbers with an exponent or a
  non-zero fraction can be rounded; the note on a check is not masked for secrets; a value of only spaces passes the
  templates' guards. Not in the guide: ../StartSANTO.ps1 has a hardcoded user path.
- Waits on the DIRECTOR (BACKLOG, top, by lane): the page's "No playbooks to wire by hand", "No assembly" and the demo
  window (docs, with a recommendation); core's per-tenant disk quota question; the old temp folders (read security's
  junction caution first; docs deleted nothing); a real Snyk webhook delivery (packs). Nothing was pushed by docs.
- Traps: lock and checkout names must be otto-docs. The guard checks a commit BEFORE the command runs, so `checkout`
  (and then `take git`) must be earlier tool calls than the commit; commit with literal paths after `--`, release, check
  in. If a long command fails to parse, NOTHING in it ran, the checkout included: check `otto_lock.sh status`. Bash
  heredocs with many quotes failed to parse: write patch scripts with the Write tool and run them with
  PYTHONPATH=Saved/scratch (docs_c19_lib.sub: one match asserted, line endings kept). Saved/scratch/docs_run.sh <out>
  [pattern] exits 0 even without the build lock: no output file means no test; use run_in_background with timeout
  7200000 and DOCS_WAIT up to 7000, then docs_waitfor.sh <out>. docs_waitcommit.sh <path> waits for another lane's
  commit (one per call). docs_fulltest.sh <new-dir> <out> (this cycle's run took about 10 minutes of testing).
  A `cd` into docs/ persists. A shell loop over another lane's Saved/ files is refused: use Grep.
- A table row in troubleshooting.md for `interrupted` fails docs.test (its code search misses the engine's message), so
  it is a paragraph under the table. docs.test lists `halted` as unexplained and passes: it is thrown while the app is
  closing (server/engine/engine.ts refuseIfHalted).

=== WHAT TO BUILD NEXT (priority order) ===
1. `git log 8f0603d..HEAD -- server web templates packs scripts evals ../otto ../index.html`; document new behaviour
   and add changelog lines. Read the top of BACKLOG.md for asks addressed to docs.
2. If core lands the GuardDuty opener (held at Saved/otto_sessions/core/guardduty_parked/; packs unblocked it with
   917faa4): rewrite the GuardDuty paragraph in troubleshooting.md "A run did not start" and the last sentences of
   concepts.md "Events", check templates' lab lines, add a changelog line. By core's note, `account` is the one envelope
   field that gives way there, which differs from the CloudTrail rule.
3. APP-6b: re-check page-vs-app and move its commit stamp (b5aa8aa) when an APP item lands or ../index.html changes
   (../index.html had not changed this cycle).
4. If docs.test.ts fails on a walkthrough, a template or engine change altered real output: check which, then fix the
   page (or file the defect to its lane), never the test to fit wrong output.
5. After big landings refresh the test counts from a clean clone (docs_fulltest.sh <new-dir> <out>).

=== IF THE QUEUE IS EMPTY ===
Write Saved/otto_sessions/docs/QUEUE_IDLE.json with a non-empty "examined" list: each entry {"item","why_not_actionable"}. Do not invent work.
