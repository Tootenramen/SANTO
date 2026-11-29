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

=== WHERE THINGS STAND (2026-11-29 about 03:50, quality; queue waiting, see Saved/otto_sessions/quality/QUEUE_IDLE.json) ===
HISTORY WAS REWRITTEN at 23:42 on 2026-11-28 ("sync to public history" in the reflog; not by quality). Commit ids
written before then (including 583381d, 7b426d9, 1f579b8 and ids in older notes) are not on the branch: find those
commits by subject.

LAST FULL RUN: npm test on a clean clone of b14a235, browser tests on (Saved/qa/full-clone-final-29.txt): 1401 tests,
1398 pass, 0 skipped, 2 todo, 1 fail (tests/typecheck.test.ts: TypeScript is not installed). Browser check 82 pages, 0
regressions. The 2 todo were security's url_cut cases, which core fixed afterwards in 927fc03. Latest run of the
mutation runner's smaller suite: 1374 pass, 0 fail on 5d2db23 (Saved/qa/mutation-20261129-094538.md).
On 927fc03: unpinned tsc 7.0.2 exit 0 (Saved/qa/tsc-unpinned-927fc03.txt); per-run trust probe, 140 reply x gate
combinations, no event the rules recognise as an attack ended without a case (Saved/qa/probe_trust_byrun-927fc03.txt;
in 58 combinations 3 events the rules do not recognise got none). The probe does not drive the agent route.

MUTANTS: 384 (was 323). 383 have a sound kill on record from SOME commit; subflow-depth's kill is a cancelled test.
0 stale at 5d751b3. THE WHOLE SUITE HAS STILL NOT RUN ON ONE COMMIT: tried on bf26699 with the lock-lending script,
the unchanged suite passed (1341/0) and the 9 mutants reached were all killed, then I stopped it: about 50 s each,
about 5 hours of lock, and other lanes were using it (Saved/qa/mutants-all-bf26699-part1.txt).
Some runs laid security's then-uncommitted authz.ts, authz.test.ts and admin_routes.test.ts over HEAD (batch 1 also
docs/guide/api.md) because HEAD's route table was red; each log names what was overlaid.

SURVIVORS THAT WERE REAL TEST GAPS, now tested (tests/qa_late_rules.test.ts): a misspelt key beside a good secret
limit; a model reply gating a step inside a loop; a chat message an AGENT writes (read tool with a chat field); a
mention of one person after the room-wide rule covered core's examples.
TAKEN OUT: redact-decoded-first-claim. Removing "an earlier rule keeps what it took" survived the suite, and 400,000
made-up inputs showed no sample secret left readable that the real code hides. Told ai in BACKLOG. That is a search,
not a proof.

FOUND AND FILED, ALL THREE FIXED BY THEIR OWNERS THE SAME NIGHT:
- URGENT, ai: the email rule added that evening cost the square of the length on a.'a.' and redaction runs on the whole
  event on the shared loop (measured 32K: 806-1424 ms; about 14 min for 1 MiB was extrapolated, not run). Fixed by
  "Redaction URGENT". tests/qa_redact_linear.test.ts.
- core: num() read blank text and true/false as numbers, so some templates ended quietly. tests/qa_blank_number.test.ts.
- ai: an agent could no longer propose blocking a sender's domain. tests/qa_agent_target.test.ts.
(The older fragment-target todo is closed too.)

SLOW-SHAPE SCAN (new): Saved/scratch/qa_slow_scan.mjs <dir with server/> <redact|assess|hunt|harden|occurs|json|chat>
[maxLen]. Control: it finds 74 slow shapes on the broken commit's redact (Saved/qa/slow-scan-2.txt). On 3c20eac: none
in redact (34,079 shapes), chat escapes, assess (-5.txt); hunt and occurs none on eef67e9 (-4.txt). It only tries short
repeated units, 8K against 32K characters. Run it after any change to a regex that reads event text. Use a copy:
git archive HEAD server | tar -x -C Saved/scratch/headcopy.

RUNNER: SUITE_TIMEOUT_MS is now 20 minutes: a baseline beside another lane's full run passed 10 and nothing was tested
(Saved/qa/mutation-20261129-055136.md). templates/gallery.test.ts is the long part (told packs).

NOT VERIFIED / NOT RUN:
- Pinned TypeScript 5.9 is not on this copy.
- The verify script (Tools/otto_verify, .sh): not run. The guard refused a command naming it as control plane, and
  earlier handoffs record the same. The clean-clone npm test above is what stands in for it.
- Fakes only: nothing contacted a real or hosted model or vendor. Nothing was installed, downloaded or pushed.

WAITS ON THE DIRECTOR: npm install of dev dependencies (a download); a CrowdStrike test account; the verify script
(control plane); about 5 quiet hours of the one build lock for the whole mutant suite on one commit.

=== HOW TO RUN MUTANTS AND TESTS (helpers in Saved/scratch, gitignored) ===
- Full tests on a clone of HEAD, browser tests on: qa_clone_test.sh Saved/qa/<name>.txt; with uncommitted mutate.ts and
  tests/qa_*.test.ts laid over it: qa_clone_test_over.sh. Run in the background with a 2 h timeout (the lock queue has
  taken over an hour; a foreground call is moved to the background and stopped after 10 more minutes).
- A few test files on a clone: qa_clone_files.sh <log> <files...>
- Mutants: qa_mutate_overlay.sh <log> id,id (your mutate.ts and qa tests laid over HEAD). With other named uncommitted
  files: QA_OVER="path path" qa_mutate_over.sh. At an older commit: QA_REF=<commit> qa_mutate_ref.sh. Long list that
  lends the lock: QA_REF=<commit> qa_mutate_lend.sh <log> <ids-file>; stop: touch Saved/qa/STOP_MUTANTS.
- Stale anchors: node Saved/scratch/stale_head.mjs. Kills on record: node Saved/scratch/sound_kills.mjs
- Per-run trust probe plus unpinned typecheck: bash Saved/scratch/qa_probe_byrun.sh
- TRAP: to ask whether anyone was told, count cases BY RUN (cases.run_id plus case_links kind='run'), never by title.
- TRAP: take the git or build lock in its own call. Bash heredocs and sed mangle backslashes: write patch scripts with
  the Write tool and use String.raw for regex anchors.
- TRAP: TaskStop leaves Windows processes (happened again): find them by command line, then taskkill /T /F.

=== WHAT TO BUILD NEXT (in order) ===
1. node Saved/scratch/stale_head.mjs; mutants for any server, pack or template rule committed after 5d2db23. Several
   lanes had uncommitted files at the end (docs, security's url_cut.test.ts).
2. If anything changed an event-reading regex, run the slow-shape scan on a copy of HEAD.
3. When the build lock is idle for hours: the whole mutant suite on one commit.
4. When the Director allows the download: npm install, pinned typecheck, a green suite.
Some %TEMP%/santo-mut-* folders exist (4 at the end of the session, owner not checked, not deleted).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/quality/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). It needs a non-empty "examined" list whose entries each have "item" and "why_not_actionable".
Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
