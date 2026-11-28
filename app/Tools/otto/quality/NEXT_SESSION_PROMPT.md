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

=== WHERE THINGS STAND (2026-11-27, quality; STOPPED ON ORDER, queue NOT idle) ===
WHY IT STOPPED: the Remote Control (VERDE) session relayed "Director: design only now; your lane is switched off". Tools/OTTO_STOP_quality
exists. This was not a context threshold and the queue is not finished.

LANDED (committed):
- b88e3c1  32 mutants for rules landed since 7137f09, four new killing tests, tests/qa_hunt_linear.test.ts (fast guard; a mutant
           can name a "first" test), and the two EventScope type errors core had filed for quality.
- b967b72  the mutation suite now runs packs/*.test.ts (it never had); three pack rollback mutants.
- 49c4041  a "neighbour tests" stage (same folder + tests/) before the full suite.

VERIFIED (exports of HEAD plus quality's test files):
- Part 8, 4deec20: 31/32 killed (Saved/qa/mutation-20261127-161724.md). The survivor was a real test gap (AI taint passed on
  through another step's output in the approval preview); with its new test, the five engine mutants 5/5 (-162226.md).
- Pack rollback + failed-lookup mutants on b88e3c1: baseline 866/0, 4/4 (-163228.md).
- Neighbour stage, partial rerun on b967b72: body-limit, idempotency, unknown-step killed there in 41-59 s.
- Typecheck with the UNPINNED compiler core found (TypeScript 7.0.2, ../otto/dashboard/node_modules): exit 0
  (Saved/qa/tsc-part8.txt), on the shared tree before b88e3c1. The pinned typecheck has still not run.

NOT DONE:
- Director 80/20 (last section of MISSION.md; the edit was uncommitted when read): NONE of the three priorities is tested by
  quality, and NO clean full test run was made. At stop, priority 1 was uncommitted (ai/core files in the shared tree).
  Saved/scratch/probe_trust.mjs (20 reply shapes x 6 gates over evals/injection/benign_cover.json) is written, NEVER RUN.
  One thing to look at with it, from reading only, unproven: behind a "suspicious or malicious" gate with no verdict list,
  a reply such as "false_positive" is not "benign", so it may leave no case.
- Full mutation rerun: 8 of 283 run on b967b72, 8 killed (ingress-auth, replay-window, rate-limit, body-limit, idempotency,
  unknown-step, events-no-update, events-no-delete). The other 275 were not rerun in that pass. Logs Saved/qa/mut-full-1.txt
  holds only the second attempt. (A message to the VERDE session first said 9; 8 is correct.)
- bash Tools/otto_verify.sh not run (the guard refuses it).
- packs 2d0239b (a 200 reply without the expected data reads UNKNOWN) has no mutant yet.

STILL TRUE FROM BEFORE: TypeScript is not installed (pinned version); docs tests need a .git directory (use a local clone, not
an archive, for the full run); two server/main.ts processes with dead parents were still listening and were left running
(PID 19180 port 4758, PID 10876 ports 4781/4782); one old %TEMP%/santo-mut-DrmX6P folder (11/22) was left alone.
Nothing contacted a real or hosted model.

=== HOW TO RUN MUTANTS NOW ===
- bash Saved/scratch/mutants_on_export.sh id1,id2 > Saved/qa/mut-batch-x.txt (build lock first). Saved/ is not in git: if the
  script is gone: git archive HEAD (core.autocrlf=false, core.eol=lf) into mktemp, copy the working qa/mutation/mutate.ts and
  quality's tests over it, run mutate.ts --only.
- Full rerun: node Saved/scratch/batch_ids.mjs 32, then bash Saved/scratch/full_batch.sh <k> in the background (7200 s). It
  takes the build lock itself and lends it about every 8 min.
- To stop a run cleanly: touch Saved/qa/PAUSE_MUTANTS, wait for "paused before", taskkill /T /F that node process, remove the
  file and its %TEMP%/santo-mut-* copy.
- Check anchors against HEAD before queuing: node Saved/scratch/check_anchors_head.mjs <file of ids>. The priority 1 work
  changes floor.ts and engine.ts: expect floor-* anchors to need re-pointing.
- TRAP: Bash heredocs mangle backslashes here. Write patch scripts with the Write tool.
- TRAP: the guard checks a whole command before it runs: take the git or build lock in its own call.

=== WHAT TO BUILD NEXT (only when the Director switches the lane on) ===
1. Priority 1 once committed: probe_trust.mjs on a clone of that commit; mutants for each new branch.
2. Priorities 2 and 3 as they land (CrowdStrike fake including failures; e2e from an empty install).
3. One clean full test run on a local clone of HEAD, browser gate on, reporting every failure.
4. Mutant for 2d0239b; then the full mutation rerun.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/quality/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
