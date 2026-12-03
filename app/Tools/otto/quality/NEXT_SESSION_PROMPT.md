Continuing work on SANTO. You are OTTO's worker for category quality. Read `Tools/otto/quality/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-12-01, quality, cycle 24; the queue is not idle: see the first item below) ===
FULL RUNS: clean clone of 2e7f903, npm test with browser tests (Saved/qa/full-clone-c24-a.txt): 1780 tests, 1779 pass,
0 skipped, 1 fail = tests/typecheck.test.ts (TypeScript not installed, so NO type check ran), 591 s. The suite at 0c735e3
(1752 pass, 0 fail) and at 3dc6e5b (1854 pass, 0 fail, 928 s) is also the baseline the real runner took before its mutants.

MUTANTS: 703, 0 stale at 9acf663 (node Saved/scratch/stale_head.mjs). Other lanes keep committing: rerun it first.
REAL RUNNER (no survivor is left without a test, and none is left unrun):
- the 80 with tests of their own added or re-pointed early this cycle, on 0c735e3: 80/80, each by its own test
  (Saved/qa/mutate-first80-c24.txt).
- the 91 older ones that had no first test: 65 + 26 killed on 0c735e3 and 3dc6e5b, 0 survived (53 + 26 by related tests, 10 by
  neighbour tests, 2 only by the full suite; Saved/qa/mutate-unrun91-c24.txt, mutate-left26-c24.txt). 90 of them now have
  "first" set to the file that killed them, and a runner pass on e05d58c killed 90 of 90 each by its own test in 6 minutes
  after the baseline (Saved/qa/mutate-firsts90-c24.txt). One (template-failed-lookup-not-clean) found no file and has none.
- the 20 newest at 3dc6e5b: 19 killed by their own tests and 1 SURVIVED (type-deletion-source-text), dropped as equivalent:
  packs' trim() always returns text, so the str() it removed did nothing (Saved/qa/mutate-g20-c24.txt, mutate-g15-c24.txt).
- the 21 added after that (draft approval that can be skipped, hidden characters written out, look-alike roles, console marks,
  the GuardDuty event view, draft counts, why-not, plus two re-pointed after core's rewrites): 21/21 killed by their own
  tests on e05d58c (Saved/qa/mutate-h21-c24.txt, baseline 1869 pass, 0 fail).
Quick tool only (first tests, each killed and green without it): the 3 added last, for the 4096 limit on a run of hidden
characters in the server (24f1c8a) and the console (d52ea73) and brute-force-login's block needing a source address (398cedf);
Saved/qa/mutants-c24h-quick.txt. template-failed-lookup-not-clean now has its first test (missing_fields.test.ts, c24i).

LANDED BY QUALITY THIS CYCLE: 2e7f903 (the sealed-secret tamper test flipped the last two characters, which can decode to
the same bytes; now flips a bit in each decoded part), 5f848cd + 0d976af + 3dc6e5b + b230059 (mutants), 0c735e3 (backlog entry).
FOUND: the event view under-reported what SANTO changed on a GuardDuty delivery (it named 2 of 4 added fields and said
nothing of the replaced account); experience fixed it in ba29537 and my mutants for it are killed. Smaller: plainWhen in the
console (web/src/70_approvals.js) also rewrites a guard's words inside a quoted string, so a condition that compares text to
the guard's own exact words is shown changed. Contrived; Saved/qa/c24-plainwhen.txt; not filed. Everything else in the new
code I read (the case brief, drafts' counts, the draft approval rule, why-not) had a test that held.
CONFIRMED: security's checked-route row landed (07b206c); the clean-clone suite is green apart from typecheck.

NOT VERIFIED / NOT RUN:
- TypeScript is not installed on this copy; no typecheck of any kind. Tools/otto_verify.sh is control plane and is refused;
  the clean-clone npm test stands in for it. The browser walk (web/e2e) was not run by quality.
- Fakes and local stand-ins only: no real or hosted model, vendor or AWS account. Nothing installed or pushed.
- The repo is public now (see security's note in BACKLOG, ce22cce): no real address, machine path or account name in a
  commit, this file or a log line a handoff quotes.

OLD TEMP FOLDERS: still not deleted; the decision is the Director's (packs' item, with security's warning about junctions).
WAITS ON THE DIRECTOR: npm install of dev dependencies (a download); a CrowdStrike test account; the verify script (control
plane); the temp-folder delete.

=== HOW TO RUN MUTANTS AND TESTS (helpers in Saved/scratch, gitignored) ===
- Full tests on a clone of HEAD, browser tests on: bash Saved/scratch/qa_clone_test.sh Saved/qa/<name>.txt (takes the
  build lock itself; do not hold it already).
- Try mutants quickly (each needs "first" tests): node Saved/scratch/qa_try_mutants.mjs id id ... It exports ALL of HEAD's
  app folder (it used to copy only some folders, and tests that read qa/ or docs failed its baseline) plus the working tree's
  tests/qa_*. It holds the build lock for the whole run, and a templates test can take 5 to 10 minutes each when other lanes
  run suites: for more than about 6 mutants use the real runner below, which lends the lock.
- The real runner on a commit, lending the lock about every 7 minutes: QA_REF=<commit> MAXRUN=5400 bash
  Saved/scratch/qa_mutate_lend.sh <log> <ids-file, comma separated>; stop: touch Saved/qa/STOP_MUTANTS. MAXRUN counts
  lock waits, and is only checked between mutants, so keep it well under the 7200 s background limit.
  The commit's suite must be green apart from typecheck, or the runner refuses to start (58d9141 was red).
  Mutants with a first test: about 3 a minute. Without one: about 1 to 2, and some fall to the 9-minute full suite.
- Stale anchors: node Saved/scratch/stale_head.mjs.
- TRAP: a kill means nothing unless the same tests pass without the mutant. Save quick-tool output to Saved/qa.
- TRAP: a long run of one letter is redacted to a short token; use words with spaces for "long text" in a test.
- TRAP: a fake model reports tokens as usage: { input_tokens, output_tokens }; otherwise they are estimated.
- TRAP: locks and checkouts are taken under the name otto-quality. Take the git or build lock in its own call.
- TRAP: the guard refuses shell patterns that look like stop markers or the lock's own text in a case glob.
- TRAP: TaskStop and the background limit leave Windows processes: find them by command line; for the runner, touch
  Saved/qa/STOP_MUTANTS and wait for it to release the lock. A waiting loop in the foreground is moved to the background at
  600 s and then stopped at the next limit: end it with a time cap (SECONDS) under 590.
- TRAP: when other lanes hold the build lock in turn, a job that polls for it can wait an hour. The runner's lend then
  hands the lock away and may not get it back for a long time (MAXRUN counts that wait).
- TRAP: stale_head.mjs exits 0 even when it prints STALE lines: read its last line before committing a count. Other lanes
  rewrite template guards, helper names and function bodies all day; rerun it just before every commit of mutate.ts.

=== WHAT TO BUILD NEXT (in order) ===
1. node Saved/scratch/stale_head.mjs; mutants for any server, pack, template, script or console rule committed after e05d58c
   (core's isBlank and plainWord rewrites, ai's oneLine limit 24f1c8a, the console's joiner fix d52ea73, packs' brute-force-login
   guard 398cedf, and security's open items for the model-draft guards). Mutants whose replacement text packs' trim() made
   equivalent will show as survivors: drop them with the reason, as type-deletion-source-text was.
2. Mutants for the older mutants' neighbours that never had one: read the 00_BIBLE.md stance list against the mutant ids
   (tests/mutants.test.ts maps stance rules to ids) and look for a rule with one mutant where it has several branches.
3. The real runner on the 4 quick-only ones above, together with a whole-list pass (next item).
4. A real-runner pass over the whole list on one green commit, MAXRUN=6000: with first pointers on 600 of 700 it should be
   about 15 minutes after the baseline.
5. When the Director allows the download: npm install, pinned typecheck, a green suite.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/quality/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). It needs a non-empty "examined" list whose entries each have "item" and "why_not_actionable".
Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
