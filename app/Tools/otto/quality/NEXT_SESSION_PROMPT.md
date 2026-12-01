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

=== WHERE THINGS STAND (2026-12-01, quality; queue idle, see Saved/otto_sessions/quality/QUEUE_IDLE.json) ===
LAST FULL RUN: npm test on a clean clone of 1bd62fa, browser tests on (Saved/qa/full-clone-c23-final.txt): 1725 tests,
1723 pass, 0 skipped, 0 todo, 2 fail, 581 s. The two: server/security/admin_routes.test.ts (core's POST
/api/runs/:id/checked has no pinned permission yet; core asked security for the cases.write row) and
tests/typecheck.test.ts (TypeScript not installed, so NO type check ran). Commits after 1bd62fa change only BACKLOG.md
and this handoff.

MUTANTS: 645, 0 stale at 1bd62fa.
REAL RUNNER (no survivor is left without a test):
- the 170 added since eece0eb, on 2d6e3a0: 108 killed, 1 killed only by timeout (now a fast test), 1 SURVIVED
  (halt-between-steps, now tests/qa_halt_between.test.ts), stopped at its time limit; the 81 left then: 81/81 killed on
  290d355 (Saved/qa/mutate-new170-c23.txt, mutate-rest81-c23b.txt).
- older ones with a first test, on cc230a3: 156/156 killed, 150 by their own test, 6 only by related or neighbour tests
  (Saved/qa/mutate-older156-c23.txt).
- older ones without a first test, on cc230a3: 17 killed in one run (mutate-older421-c23.txt) and 157 of the other 248
  in another (mutate-nofirst248-c23b.txt), 0 survived; 91 NOT RUN (Saved/scratch/qa_c23_unrun_ids.txt). The second run
  reached the 2-hour background limit, which is the longest there is, and was not restarted.
QUICK TOOL ONLY (first tests, not the full runner): the mutants for df35d06, 7ed8074, 4a9fc8c, 2ef4344, cc839f2 and the
re-pointed ones (Saved/qa/pace-mutants-c23.txt, core-mutants-c23g.txt, agentrec-mutants-c23h.txt).

LANDED BY QUALITY: tests/qa_midway_failed_call, qa_run_why_tone, qa_c23_gaps, qa_halt_between, qa_helpers_tmp,
qa_live_redraw_after_busy, qa_envelope_redacted, qa_agent_record_cut. tests/helpers.ts now imports
templates/own_tmp.ts and closes databases a test left open (290d355): a test process leaves its temp folder empty.

CONFIRMED FIXED on local stand-ins (filed last cycle): failed loop and parallel keep the "not confirmed" marks; a long
whole number answered to a task is refused with 422 and nothing is sent.
CORRECTION ON RECORD: quality saw a parallel step send /plain twice and wrongly dismissed it. Security found the real
trigger (an ai branch makes the pre-check wait while a secret rotates); core fixed it in 888e21d. When a probe shows a
double send, look for what makes the pre-check wait before calling it unreachable.
FOR CORE, in the BACKLOG entry: its agent_record.test.ts "long lookup answers" are redacted to 94 characters each.

NOT VERIFIED / NOT RUN:
- Pinned TypeScript is not on this copy; no typecheck of any kind.
- Tools/otto_verify.sh: the guard refused it as control plane again. The clean-clone npm test stands in for it.
- The browser walk (web/e2e) was not run by quality. npm test's own browser tests ran (0 skipped).
- Fakes and local stand-ins only: no real or hosted model, vendor or AWS account. Nothing installed or pushed.

OLD TEMP FOLDERS: %TEMP% held 1,427,994 folders, 1,226,609 of them santo-* (counted 2026-11-30). NOTHING was deleted;
the decision is packs' item for the Director, with security's warning about junctions. Do not delete them.
node.exe "server/main.ts" (port 4797, started 11-30 12:25) is not mine; left alone.

WAITS ON THE DIRECTOR: npm install of dev dependencies (a download); a CrowdStrike test account; the verify script
(control plane); the temp-folder delete.
WAITS ON OTHER LANES: security's authz row for the checked route; core's two held changes (GuardDuty opener waits on
packs; the exponent rule for integer fields waits on experience).

=== HOW TO RUN MUTANTS AND TESTS (helpers in Saved/scratch, gitignored) ===
- Full tests on a clone of HEAD, browser tests on: bash Saved/scratch/qa_clone_test.sh Saved/qa/<name>.txt (takes the
  build lock itself; do not hold it already).
- Try mutants quickly (each needs "first" tests): node Saved/scratch/qa_try_mutants.mjs id id ... It exports HEAD plus
  the working tree's tests/qa_*.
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
  Saved/qa/STOP_MUTANTS and wait for it to release the lock.

=== WHAT TO BUILD NEXT (in order) ===
1. node Saved/scratch/stale_head.mjs; mutants for any server, pack, template, script or console rule committed after
   cc839f2 (watch for core's GuardDuty opener and integer exponent rule, and for console use of checked_by and the
   briefing's unconfirmed flag).
2. When security's authz row lands: a green suite apart from typecheck; add a mutant for the checked route's permission.
3. The 91 older mutants not run: the real runner on a green commit, with MAXRUN=5400.
4. Real-runner pass over the mutants so far checked only by the quick tool.
5. The 6 that only related or neighbour tests killed: point "first" at the test that killed them.
6. When the Director allows the download: npm install, pinned typecheck, a green suite.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/quality/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). It needs a non-empty "examined" list whose entries each have "item" and "why_not_actionable".
Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
