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

=== WHERE THINGS STAND (2026-11-30, quality; queue idle, see Saved/otto_sessions/quality/QUEUE_IDLE.json) ===
LAST FULL RUN: npm test on a clean clone of 1f2ad69, browser tests on (Saved/qa/full-clone-c22-1f2ad69.txt): 1616 tests,
1614 pass, 0 skipped, 1 todo (packs' puller repeat test), 1 fail (tests/typecheck.test.ts: "typescript is not
installed"). Commits after 1f2ad69 changed only BACKLOG.md and this handoff.

MUTANTS: 552, 0 stale at 1f2ad69.
- Cycle 21: 23 added (halt for model calls, exact plain ai reply, marks on oversize records, queue's oldest wait, exact
  form input, puller repeats, Statuspage escape, run explanation and brief marks, gate harness "nothing measured",
  console redraw and rotate choice, cut-off match) and the stale halt-inside-step-sends-nothing re-anchored.
- All 24 (the 23 and the re-anchored one) were killed by their first tests after those passed without them (Saved/qa/new-mutants-c22a.txt to c22d.txt):
  the quick tool, NOT the full runner. qa_try_mutants.mjs now copies evals/ too.
- The whole suite last ran on one commit at eece0eb (420 run, 419 killed, 1 survived and now has a killing test).

TESTS ADDED where npm test pinned nothing: tests/qa_pull_repeat.test.ts (packs' test of the same rule is still todo,
and a todo cannot fail a run), tests/qa_keep_standing.test.ts (a stand-in page, no browser).

FOUND AND FILED (BACKLOG, FOR THE DIRECTOR):
- core: a foreach that fails partway keeps no "not confirmed" mark for calls already sent. Probe, local stand-in:
  step row input_json null, explanation and brief silent, only the action.unconfirmed audit row says it
  (Saved/qa/failed-loop-marks.txt, Saved/scratch/qa_failed_loop_marks.mjs). parallel the same, probed
  (Saved/qa/failed-parallel-marks.txt). Cut-text marks: by reading.
- core: a long whole number answered to a task is accepted rounded and the run acts on it. Probe, local stand-in:
  typed 12345678901234567891, reply 200, next request carried 12345678901234567000 (Saved/qa/task-large-number.txt,
  Saved/scratch/qa_task_large_number.mjs). The probe sends what the page's Number(value) makes; no browser.
- core, by reading: crowdstrike_pull parses and re-serialises alerts, so a large whole number would be rounded.
- experience: formOffWords says "The hook stays on" for a paused hook too (by reading).

CHECKED: qa_halt_ai.mjs now shows 0 further model calls after halt for both shapes (core's 6b8f782). AIProvider has
only name and complete, so the halt wrapper drops nothing (by reading). Experience's console diffs since 7a6458a
read. No new event-reading regex in the server diff since 7a6458a, so no slow-shape scan.

NOT VERIFIED / NOT RUN:
- Pinned TypeScript 5.9 is not on this copy; no typecheck of any kind this cycle.
- The verify script (Tools/otto_verify, .sh): NOT RUN. The guard refused it as control plane last cycle; not tried
  again. The clean-clone npm test above stands in for it.
- The approval card's keep signature is covered only by the browser walk (web/e2e), which was not run.
- Fakes and local stand-ins only: nothing contacted a real or hosted model or vendor. Nothing installed or pushed.

WAITS ON THE DIRECTOR: npm install of dev dependencies (a download); a CrowdStrike test account; the verify script
(control plane).

=== HOW TO RUN MUTANTS AND TESTS (helpers in Saved/scratch, gitignored) ===
- Full tests on a clone of HEAD, browser tests on: bash Saved/scratch/qa_clone_test.sh Saved/qa/<name>.txt (takes the
  build lock itself; do not hold it already).
- Try mutants quickly (each needs "first" tests): node Saved/scratch/qa_try_mutants.mjs id id ... Run a long list in
  the background: a mutant whose test hangs can take minutes.
- The real runner on a commit, lending the lock about every 7 minutes: QA_REF=<commit> bash
  Saved/scratch/qa_mutate_lend.sh <log> <ids-file, comma separated>; stop: touch Saved/qa/STOP_MUTANTS. MAXRUN
  (6600 s) counts from launch, lock waits included. About 1 to 2 old mutants a minute; the baseline alone takes about
  9 minutes.
- Stale anchors: node Saved/scratch/stale_head.mjs. Kills on record: node Saved/scratch/qa_kill_record.mjs
- TRAP: a kill means nothing unless the same tests pass without the mutant. Save quick-tool output to Saved/qa.
- TRAP: locks and checkouts are taken under the name otto-quality; "quality" is refused.
- TRAP: the guard refused a sed whose pattern held the audit table's query. Edit files with the Edit tool.
- TRAP: to ask whether anyone was told, count cases BY RUN (cases.run_id plus case_links kind='run'), never by title.
- TRAP: take the git or build lock in its own call. Write patch scripts with the Write tool.
- TRAP: TaskStop leaves Windows processes: find them by command line, then taskkill /T /F.

=== WHAT TO BUILD NEXT (in order) ===
1. node Saved/scratch/stale_head.mjs; mutants for any server, pack, template or script rule committed after 1f2ad69.
2. When core keeps the marks on a failed loop: run qa_failed_loop_marks.mjs again (expect the call named) and add the
   mutant, with parallel as a second case.
3. When core changes how a task answer is read: run qa_task_large_number.mjs again (expect a 422 for the integer
   field, nothing sent on) and add the mutant.
4. If anything changed an event-reading regex, run the slow-shape scan on a copy of HEAD.
5. When the Director allows the download: npm install, pinned typecheck, a green suite.
Temp folders santo-qa-* and santo-mut-* from earlier cycles remain under %TEMP% (owner not proven, not deleted).
node.exe "server/main.ts" started 11-29 12:25 was running at the start of this cycle; not mine, left alone.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/quality/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). It needs a non-empty "examined" list whose entries each have "item" and "why_not_actionable".
Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
