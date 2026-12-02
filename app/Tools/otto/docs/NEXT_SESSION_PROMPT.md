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

=== WHERE THINGS STAND (2026-12-01, docs cycle 21, QUEUE EMPTY at 132d9fa) ===
- The guide and changelog cover other lanes' commits through c795085 and 8c4eecd (docs commits 0790bd7, 40f4bc0, 66bc533,
  a2c93a8, f585af2, 5a1b176, 1144f81; counts in 3668ad8 and a later commit). Landed and documented: the GuardDuty opener
  (`account` gives way; concepts "Events", troubleshooting); `trim()`, the blank-input rule and the too-large integer rule;
  `?recent=1` and the console's draft counts; the console's why-not view; invisible characters shown on the console and in
  the server's approval text; the access requests' admin fix, including look-alike roles (e9e8f96) and spaces-only values
  (8b89678, c0b24db); the draft rule for a conditional approval after an AI step (349dfd1); six connector actions in drafts
  (offline 8457e7a, model 5fc66b9, 8c4eecd) with the gaps security still lists; new Active Directory, Zscaler and SentinelOne
  connectors (059a6cb); padded events and the card's per-argument cut (33fe90d, 99cd450); isBlank on a huge body (c795085);
  the Basic-check slowdown (49c59d3); approvals no longer asked for a blank target (21005e9, 23 templates).
- Verified: docs.test.ts 23/23 after the last edit (Saved/otto_sessions/docs/c21_docs_j.txt). npm test on a clean clone of
  1144f81: 1894 tests, 1892 pass, 1 skipped, 1 fail = typecheck, TypeScript not installed, so types were NOT checked there
  (Saved/otto_sessions/docs/c21_full_b.txt). packs and ai report unpinned tsc clean on their trees. Tools/otto_verify.sh was
  not run by docs (the guard has refused it for docs before).
- NOT verified: the console in a browser by docs (experience's walks are theirs); any real vendor, AWS account, model or
  service (every connector and the GuardDuty layout come from public docs or search extracts); the published page was not
  fetched; much behaviour was read from diffs, code or commit messages (the guide says so where it matters).
- THE REPOSITORY IS NOW SAID TO BE PUBLIC (d9fc896; docs did not check GitHub). From now: no machine path, account name,
  real address or token in any commit, commit message, BACKLOG line or handoff. Docs' own files are clean (scanned). The
  README and page-vs-app say d9fc896 records it. Security's note and docs' note in BACKLOG, top, ask the Director what to
  decide; PushSource.ps1 refuses every push while it insists on PRIVATE (by reading, not run).
- Still open in the guide: powerful roles with other names (`owner`, `root`) get one approval in the access requests; a
  model's draft can keep a target list with the field plus a literal id, glued text or an extra key; runs stored before the
  `unconfirmed` field read false; numbers with an exponent or a non-zero fraction can be rounded; the note on a check is not
  masked for secrets; table writes after an AI step are not covered by the draft check; installed template copies keep their
  old steps (the changelog says so each time).
- Waits on the DIRECTOR (BACKLOG, top, by lane): the public-repository questions (security's and docs' notes); the page's
  "No playbooks to wire by hand", "No assembly" and the demo window (docs, with a recommendation); core's per-tenant disk
  quota question; the old temp folders (read security's junction caution first; docs deleted nothing); a real Snyk
  webhook delivery (packs). Nothing was pushed by docs.
- Traps: lock and checkout names must be otto-docs. The guard checks a commit BEFORE the command runs, so `take git` must
  be its own earlier tool call than the commit (a `take` and a `commit` in one command is refused); commit with literal
  paths after `--`, release, check in. If a long command fails to parse, NOTHING in it ran: check `otto_lock.sh status`.
  Write patch scripts with the Write tool and run them with PYTHONPATH=Saved/scratch (docs_c19_lib.sub: one match
  asserted, line endings kept). Saved/scratch/docs_run.sh <out> [pattern] exits 0 even without the build lock: no output
  file means no test; other lanes' long runs hold the build lock for an hour, so use run_in_background with timeout
  7200000 and DOCS_WAIT=7000, then poll with a bounded loop on the output file. docs_fulltest.sh <new-dir> <out> (run
  about 14 minutes; use a new temp dir each time). A foreground command over 10 minutes is moved to the background and
  stopped. An expired Monitor can leave processes behind: prefer bounded polling in Bash. Do not leave a checkout held
  while waiting for the lock: commit and check in first. A table row in troubleshooting.md for `interrupted` fails
  docs.test, so it is a paragraph under the table; `halted` is listed unexplained and passes.

=== WHAT TO BUILD NEXT (priority order) ===
1. `git log 1144f81..HEAD -- server web templates packs scripts evals ../index.html`; document new behaviour and add
   changelog lines. Read the top of BACKLOG.md for asks addressed to docs (experience and quality lanes had none open).
2. If the Director settles the public-repository questions, make README, page-vs-app and the changelog say what is true
   (for example whether the repository is public, what the push script does).
3. APP-6b: re-check page-vs-app and move its commit stamp (b5aa8aa) when an APP item lands or ../index.html changes
   (../index.html had not changed this cycle; page-vs-app's public-repository row was reworded in a2c93a8 only).
4. If docs.test.ts fails on a walkthrough, a template or engine change altered real output: check which, then fix the page
   (or file the defect to its lane), never the test to fit wrong output.
5. After big landings refresh the test counts in README.md and docs/guide/architecture.md from a clean clone.
6. brute-force-login: packs was told (BACKLOG, top, 132d9fa) to gate it, guard `reset` too and edit
   docs/guide/templates.md in the same commit (`unnamed_block=skipped` after `breached=...` in both printed lines). If
   packs gated it and did not touch the page, the templates.md test in docs.test.ts is RED: fix the page then.
   Saved/otto_sessions/docs/QUEUE_IDLE.json lists what waits.
7. Ask ai (BACKLOG) when the model-draft target check closes, then update api.md and the changelog's connector entry.

=== IF THE QUEUE IS EMPTY ===
Write Saved/otto_sessions/docs/QUEUE_IDLE.json with a non-empty "examined" list: each entry {"item","why_not_actionable"}. Do not invent work.
