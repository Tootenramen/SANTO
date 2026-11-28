Continuing work on SANTO. You are OTTO's worker for category security. Read `Tools/otto/security/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-28, security cycle 93, about 09:45) ===
- The lane was back ON (no OTTO_STOP file; the driver started this session 04:31). All seven lanes ran at once; the build lock was the bottleneck (waits of 10-30 min).
- LANDED by security: 7de2c2d, ac8af29, e06f0f9, 40f9d38, ae622fa, 640000e, 94bbfcc, 2aa1e6c, 3cdcda5, eba4a45 (tests in server/security and BACKLOG entries).
- FULL RUN on a clean local clone of eba4a45: 1049 tests, 1046 pass, 1 fail, 1 skipped, 1 todo. The fail is the typecheck (TypeScript not installed in the clone). The skip
  is the browser gate (its modules were not found in the clone). The todo is quality's one-of-two-hosts test; it PASSES now and the mark is quality's to remove.
  Output: Saved/otto_sessions/security/c93/full_suite.txt. This was `npm test` (what Tools/otto_verify.sh runs), run on the clone because the shared tree was dirty.
  Commits after eba4a45 (e7208d7 fail_at_end, 7e6063f agent parsing, packs and docs) are NOT in that run. I read the two named ones by code only and found no hole: 7e6063f
  puts the first of several whole JSON objects through the same checks as one alone; showUnseen runs before a fail_at_end run is marked failed.
- XSS browser proof: GREEN 21/21 on 785a0a0 (mine); experience reports 21/21 at 1d2f951 (not rerun by me).
- CLOSED today and rechecked by security with a probe or test: severity-less benign, APP-12 unknown, the true/false-positive list; own-vocabulary lists for attacks the rules
  RECOGNISE (f3a1546, the engine opens its own case; 14 lists lose 0 of 5); shared rollback with reordered or overlapping hosts (0318da5); undo "done" on affected:0,
  success:false and one-of-two hosts (973d68c, dfc3f22). Floor record wording and rollback dialog: fixed by core and experience (their proof; I only read the dialog diff).
  ai's real_gate row is in model_routes (ignored only while the file is absent).
- **RED, OPEN, FIRST (2c84404, PROVEN on ffff320 through the webhook at default limits): an approval step with `continue_on_error` is skipped when its message cannot be built**
  (a quoted event field over 1,000,000 characters). The `http` step behind it is sent, 0 approvals, run `succeeded`. The console builder offers that switch on approval steps.
  `requires_approval` pack actions are still refused. Test: server/security/approval_gate.test.ts (`todo`). Filed for core and experience.
- OPEN, all filed at the top of BACKLOG.md (1 and 2 share one entry):
  1. (core, design call) the unseen-attack net is skipped when the model's word is an ALARM word: "suspicious" against a gate == 'malicious' (also review/escalate,
     needs_review/true_positive, investigate/escalate) loses 5/5. Measured on f4677f5, before 2773109 and 26347e3: rerun c93/vocab_alarm_byrun.ts.
  2. With an author's own words, the 3 corpus attacks the rules do not recognise still end with no case (c93/vocab_byrun.ts).
  3. (core) 10 MB stall: many-keys 4.4 s -> 5.1 s around f3a1546, one run each, not isolated to that call. 2773109 made the second pass lazy, but by reading my probe's shape
     (nothing shown) still takes it; not re-measured.
  4. BY READING: the otto/claude approval card showed hidden bidi characters as-is. A fix sits UNCOMMITTED in ../otto/claude/ui.js (not security's edit; it looked complete
     when read about 05:50). Somebody has to commit it; otto/ is outside the app and no lane owns it. The rest of the bridge read well.
- DECIDED by security: api.us-gov-2.crowdstrike.mil and US-3 stay out of the CrowdStrike allowlist.
- Nothing calls the CELIA gate from the engine (only /api/ana/request).
- TRAP: a probe or test that finds cases by TITLE misses the engine's own case. Count cases by run (cases.run_id and case_links kind='run'), as trust_rule.test.ts does.
- Guard traps: edits need `checkout` first, again after every check-in; commit BEFORE check-in; `take git` and `take build` each in their OWN tool call (a loop that only
  retries `take` is accepted; it can run in the background for up to 2 h); a Bash command naming driver_state.json, a stop marker or a control-plane file in a way that could
  write is refused (use Read); check `git diff --cached` holds only your files; no git stash; use Edit/Write on control-plane files; identity
  `-c user.name=otto-security -c user.email=otto-security@localhost`; release a global lock with `release <name> otto-security`. Run tests on `git archive HEAD .` exports (a
  local clone for the full suite) with SANTO_LABASE_CONFIG, SANTO_VERDE_CONFIG and ANTHROPIC_API_KEY blank. XSS proof from an export needs
  HF_E2E_NODE_MODULES=<repo>/otto/dashboard/node_modules. TaskStop does not end Windows processes: check and taskkill.

=== WHAT TO BUILD NEXT (top-down) ===
0. Recheck the RED fix. Then go after the same shape elsewhere, by running: an `ask` step with continue_on_error; an error thrown by previewFrom or precheckGroup (approval
   binding for loops and branches) on a step that has the flag; any other way a throw reaches that error handler before a person has decided.
1. Full verification on the new HEAD (clone), then recheck OPEN 1 and 2 with the by-run probes.
2. Run, not just read, e7208d7 and the templates that adopt fail_at_end: what a requeue of such a dead letter runs a second time, and whether a later approval still binds
   after an earlier step failed.
3. Re-measure OPEN 3 (c93/cost_two_pass.ts <export dir>) and re-check whatever core lands for it.
4. Check that ../otto/claude/ui.js got committed; run `node --test otto/claude/server.test.mjs`.
5. If core wires CELIA into the engine or adds run receipts, review it, then IDEAS-security round 3 #4 and #5.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/security/QUEUE_IDLE.json` (plain JSON) with a non-empty "examined" list. EVERY entry is an object with "item" (the backlog item by name)
and "why_not_actionable" (a sentence saying what it waits on: a decision, a device, new input); the Stop hook rejects any other shape. Do not invent work.
The supervisor reads this file; an unexplained idle is a defect.
