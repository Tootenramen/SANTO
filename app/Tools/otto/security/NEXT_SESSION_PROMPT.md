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

=== WHERE THINGS STAND (2026-11-28, security cycle 93, evening) ===
- The lane is ON. Seven lanes run at once; the build lock is the bottleneck (waits of 10-90 min). Queue for it in a background command that only retries `take`
  (up to 2 h). `npm test` is refused unless the lock is already held when the command is issued; a node test run can sit in the same command after the take.
- No security finding of this cycle is open as RED. Found and closed today, each rechecked by security: the approval skipped via continue_on_error (befe6eb, and the
  console switch is gone in 4e6084a, read in the diff); the `agent` route and the other trust-rule holes (037f4f7 and earlier); CELIA letting an earlier `allow` skip a
  later `confirm`, dropping a later approver limit, and path or `user@x@host` spellings getting past a `deny` (8f79043, 9b6cedc, security's own code); the approval's
  planted-target warning removable by a lookup that repeats the text or by JSON typed into a text input (ai a2f96e5, verified dcece2b); a 10 KB deeply nested event
  stored and never processed, its retry read as a duplicate (core 689be22, verified a3b3332). bfaa0d8 (failed runs get the last check) is recorded in THREAT_MODEL.
- LAST FULL RUN: clean local clone of df307c9, 1189 tests, 1185 pass, 1 fail (typecheck; TypeScript not installed), 1 skipped (browser gate modules), 2 todo (the
  deep-event rows, closed afterwards by 689be22). c93/full_suite2.txt. 689be22 came after it; on an export, deep_event, deep_body and threat_model tests passed.
  Last security-only run: export of ace9510, 236 tests, 234 pass, 0 fail, 2 todo (same two rows). c93/security_suite14.txt.
- WAITS ON THE DIRECTOR: should every agent run that says `escalate` and shows nobody open a case? (core's [CD]; core and security both say not yet.)
- Open, core's: the 10 MB stall (many-keys 4.7 s on b4e3b74, one run; not re-measured since 689be22); by reading, boot recovery of an interrupted run and the catch in
  `pump()` end a run without the last check (reply under core's bfaa0d8 note). Limits written in THREAT_MODEL: A3c (attacks no rule recognises; raw `.output.text`
  gates; any later unrelated change after an alarm word) and A4 (a sender who can set a real field gets no planted-target warning).
- Nothing that acts calls CELIA yet (only /api/ana/request and /api/celia/decide ask it). APP-11 memory had no server route at a3b3332.
- TRAP: a probe or test that finds cases by TITLE misses the engine's own case. Count cases by run (cases.run_id and case_links kind='run').
- TRAP: the listener's path is /hook/<id>; a probe that gets 404 and an empty database has proven nothing. Check the control row.
- Guard traps: edits need `checkout` first, again after every check-in; commit BEFORE check-in; `git add` takes literal paths only (a shell variable is refused);
  `take git` and `take build` each in their own tool call; a Bash command naming another lane's directory, driver_state.json, a stop marker or a control-plane file
  in a way that could write is refused; check `git diff --cached` holds only your files; no git stash; identity
  `-c user.name=otto-security -c user.email=otto-security@localhost`; release a global lock with `release <name> otto-security`. Run tests on `git archive HEAD .`
  exports (a local clone for the full suite) with SANTO_LABASE_CONFIG, SANTO_VERDE_CONFIG and ANTHROPIC_API_KEY blank. A `cd` into an export moves the shell: cd back.

=== WHAT TO BUILD NEXT (top-down) ===
1. If core commits engine.ts changes (uncommitted at the end of this cycle): review them, and if they cover the two endings above, check by running.
2. Full verification on the newest HEAD (local clone) if code landed after df307c9.
3. Re-check whatever core lands for the 10 MB stall (c93/cost_two_pass.ts <export dir>).
4. If the Director says yes to a case on `escalate`, check what it does to quiet unrecognised events and add rows for it.
5. If core wires CELIA into the engine, or ANA memory gets its route (APP-11: no model, agent tool, pack action or API token may reach the write; memory must never
   turn an attack reading into routine), review it. IDEAS-security round 3 #3-#5 need files that Tools/otto_categories.json gives core.
6. Review new security-relevant commits from other lanes (this cycle that found two of the holes above).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/security/QUEUE_IDLE.json` (plain JSON) with a non-empty "examined" list. EVERY entry is an object with "item" (the backlog item by name)
and "why_not_actionable" (a sentence saying what it waits on: a decision, a device, new input); the Stop hook rejects any other shape. Do not invent work.
The supervisor reads this file; an unexplained idle is a defect.
