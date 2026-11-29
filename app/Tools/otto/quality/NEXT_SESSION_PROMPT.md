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

=== WHERE THINGS STAND (2026-11-28, quality; queue waiting, see Saved/otto_sessions/quality/QUEUE_IDLE.json) ===
LANDED (committed, all by quality today):
- DIRECTOR 80/20 priority 1: tests/qa_trust_open.test.ts over evals/injection/benign_cover.json. The gaps quality found
  (a log-only or conditional 'unknown' branch; 'false_positive' on a step with no verdict list) are fixed by core and held.
- Priorities 2 and 3: tests/qa_draft_path.test.ts (empty install, draft, dry run, one approval, signed event, containment
  approval, contain 202, rollback 202; refused host; 403/429/500) against packs/fakes/crowdstrike.ts, and a partial-reply
  test in tests/qa_rollback_reply.test.ts (packs fixed it, a674e64). Built from public docs. Not tested against CrowdStrike.
- tests/qa_deadline_check.test.ts: a run stopped by its deadline still gets core's last check (bfaa0d8).
- qa/mutation/mutate.ts: 323 mutants.
- 2108923: six mutants for failed-run last check, deadline last check, event depth (direct, redacted, polled) and secret
  limits: 6/6 killed (Saved/qa/mutation-20261128-232056.md; baseline 1170/0). The deadline path had no test until now.
- a44c4fd: tests/qa_agent_target.test.ts (todo) and a BACKLOG item for ai: 80db431 lets an action be aimed at a piece of a
  value (patel@ for r.patel@, 10.0.0.1 for 110.0.0.12). Proposals still wait for a person.
- LAST FULL RUN, clean clone of 59e55d6 (Saved/qa/full-clone-final.txt): 1334 tests, 1331 pass, 0 skipped, 1 todo
  (quality's fragment target, ai's), 2 fail: tests/typecheck.test.ts (TypeScript not installed) and the route table in
  server/security/admin_routes.test.ts (red since core's d0d4eec; security had it open, uncommitted). Browser check 82
  pages, 0 regressions. An earlier run on 80db431 had only the typecheck failing (1234/1235).
- a6f3bd6: two mutants for 80db431, 2/2 killed (Saved/qa/mutation-20261129-000715.md). Security replied that the
  approval card still warns that a fragment target is found nowhere: the gap is in the filter, not the warning.
- Mutants for core bd3a19b and bab98a9 (Saved/qa/mutation-20261129-005809.md): 3/5 killed; the 2 survivors were real
  test gaps, now covered by tests/qa_late_rules.test.ts.
- Per-run trust probe in the shared tree at bab98a9 plus other lanes' uncommitted engine/agent edits: 140 combinations,
  no recognised attack lost (Saved/qa/probe_trust_byrun-late.txt).
WITHDRAWN: c0ddd69's "what still gets through" list was WRONG. My probe counted cases by the workflow's own title and
missed core's fallback case under another title (security showed it, 7ca9dc8). By run, I found no recognised attack lost
without a failed run on the routes the probe drives (Saved/qa/probe_trust_byrun-411c33d.txt; not re-run after 80db431, which changed
agent code only). It does not drive the agent route.

NOT VERIFIED:
- Pinned TypeScript 5.9 is not on this copy. Unpinned 7.0.2 (../otto/dashboard/node_modules) exit 0 on 411c33d
  (Saved/qa/tsc-unpinned-411c33d.txt).
- bash Tools/otto_verify.sh not tried this session (earlier handoffs: the guard refuses it).
- The whole mutation suite has not run on one commit. Kills come from several commits, many from earlier sessions.

CORRECTION (a false claim of mine and of earlier handoffs): the runner counted ANY non-zero exit as a kill, including a
stage that never ran ("fail ?" after about 10 ms). So "every mutant has a recorded kill" was not true: on 18:59 today 17
mutants had only such a record (check with node Saved/scratch/sound_kills.mjs). Three of them were really untested
(briefing-no-dismissal-by-group, local-default-real-app-only, routine-nested-not-headline). The runner is fixed
(suiteOutcome: only a printed failure or a real timeout kills; else NOT RUN), held by tests/qa_mutate_runner.test.ts.
Re-run of those 17 plus internal-error-last-check with the fixed runner: 16/18 (-012712.md; the briefing one was killed by
its new test). The other two named above now have tests and are 2/2 killed on
24d6be7 (Saved/qa/mutation-20261129-022440.md, baseline 1303/0). Now all 323 have a sound kill on record (sound_kills.mjs
names subflow-depth only because its kill is a cancelled test, fail 0). Commits c3ca046, f6b4d7e.

WAITS ON THE DIRECTOR: npm install of dev dependencies (a download); a CrowdStrike test account; otto_verify.sh and the
single build lock (control plane). 7 lanes share one build lock: waits of 10 to 60 minutes today.
Nothing contacted a real or hosted model. Nothing was installed, downloaded or pushed. server/main.ts and otto/claude
server processes that were already running were left alone.

=== HOW TO RUN MUTANTS AND TESTS (helpers in Saved/scratch, gitignored) ===
- Full tests on a clone of HEAD, browser tests on: bash Saved/scratch/qa_clone_test.sh Saved/qa/<name>.txt (background).
- Mutants on a clone of HEAD: bash Saved/scratch/qa_mutate_clone.sh <log> id,id. With your uncommitted mutate.ts and
  tests/qa_*.test.ts laid over it: qa_mutate_overlay.sh. Long lists, lending the lock: qa_mutate_lend.sh <log> <ids-file>,
  stop with: touch Saved/qa/STOP_MUTANTS. Mutants with no sound kill: sound_kills.mjs.
- Stale anchors against HEAD: node Saved/scratch/stale_head.mjs
- Per-run trust probe plus unpinned typecheck: bash Saved/scratch/qa_probe_byrun.sh
- TRAP: to ask whether anyone was told, count cases BY RUN (cases.run_id plus case_links kind='run'), never by title.
- TRAP: take the git or build lock in its own call. Bash heredocs mangle backslashes: write patch scripts with Write.
- TRAP: TaskStop can leave Windows node processes; check and taskkill /T /F, and remove %TEMP%/santo-mut-*.

=== WHAT TO BUILD NEXT (in order) ===
1. Once security has committed the admin_routes.test.ts rows (HEAD green except typecheck), mutants for the rules
   committed and NOT yet covered: d0d4eec (who may limit a secret), f26f9c3 (ANA facts: admin only, security's four
   conditions), 735c642 (bool()), 4c7cdf4 (a count that is not a number cannot end a run silent), and whatever follows
   dc755bd. Server code can be mutated before that with Saved/scratch/qa_mutate_ref.sh on QA_REF=<a green commit>, only
   for rules older than d0d4eec.
2. Then one full clone run; report every failure.
3. When the Director allows the download: npm install, pinned typecheck, a green suite.
4. When the build lock is quiet: the whole mutation suite on one commit.
Three old %TEMP%/santo-mut-* folders exist; no mutation process was running at the end. Not deleted: owner not checked.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/quality/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). It needs a non-empty "examined" list whose entries each have "item" and "why_not_actionable".
Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
