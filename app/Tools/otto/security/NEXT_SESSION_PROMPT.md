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

=== WHERE THINGS STAND (2026-11-27, security cycle 91, STOPPED EARLY about 11:50) ===
- WHY IT STOPPED: peer session "Remote Control (VERDE)" relayed from the Director: "design only now; your lane is switched off. Start nothing new, free any lock, delete or
  revert nothing, note where you stopped in your handoff, and end your turn." Tools/OTTO_STOP_security exists. Do not restart this lane's work unless the Director turns it on.
- NOTHING LANDED from security in c91 except this handoff. No test, probe or verify run happened (other lanes held the build lock). Every finding below is BY READING of
  other lanes' work, much of it UNCOMMITTED at the time, so it may have changed. Treat each as unproven.
- IN PROGRESS elsewhere when stopped: ai's fix for the severity-less "benign" (server/ai/floor.ts, trust_rule.test.ts todo mark removed); core's fix for the APP-12 gap
  (engine.ts: "unknown" only when a `when` branches on it; THREAT_MODEL line marked CLOSED) plus a guard that refuses a rollback shared with another run; console changes
  by experience. Security has rechecked NEITHER trust fix. Do not read either gap as closed on security's word.
- READ, to verify:
  (a) the engine rewrites only the literal verdict "benign" (raiseToFloor), so a step with the words true_positive / false_positive and a gate != 'false_positive' would
      still open no case when the model answers "false_positive", recognised attacks included, although ai's floorTriage now reports it.
  (b) floorTriage now returns severity_known: false with model_severity "low" as a comparison base, but raiseToFloor does not copy severity_known into the floor record and
      web/src/88_insight.js would then say the model said (or left) severity "low" when it gave none or another word.
  (c) sharedUndos matches undo input exactly: crowdstrike/sentinelone id lists that overlap without being equal (run A [d1,d2], run B [d1]) would not count as shared.
  (d) experience's uncommitted rollback dialog (web/src/60_runs.js) says "This does not check other runs" and has no way to send shared_ok; with core's guard also landed
      the text is false and a shared rollback is refused with no override in the console.
  The console diff read at that time added no innerHTML or similar sink in the added lines (a pattern search plus reading 30_hooks, 60_runs and 70_approvals only).
- PROBES WRITTEN, NEVER RUN: Saved/otto_sessions/security/c91/dismissal_words.ts (a) and rollback_overlap.ts (c). Both import from c91/export/, which does not exist yet:
  make it with `git archive HEAD .` first. (local, gitignored)
- STILL TRUE from cycle 90 (see git history of this file): full-run numbers, XSS proof on ef5f0fa (not rerun since), the 10 MB max_body stall (core's, open), the known
  limits in THREAT_MODEL A3c, and the Director's open decisions at the top of BACKLOG.md. Nothing calls the CELIA gate yet.
- Guard traps: edits need `checkout` first (new files too); commit BEFORE check-in; `take git` and `take build` each in their OWN tool call; check `git diff --cached`
  holds only your files; no git stash; use Edit/Write on control-plane files; identity `-c user.name=otto-security -c user.email=otto-security@localhost`; release a
  global lock with `release <name> otto-security`. Run tests on `git archive HEAD .` exports with SANTO_LABASE_CONFIG, SANTO_VERDE_CONFIG and ANTHROPIC_API_KEY
  blank. TaskStop does not end Windows processes: check and taskkill.

=== WHAT TO BUILD NEXT (only once the Director turns this lane on again; top-down) ===
1. Recheck the committed trust fixes on an export: server/security/trust_rule.test.ts, c90/verdict_only.ts, c91/dismissal_words.ts; dry runs and a schema with no severity.
2. Run c91/rollback_overlap.ts against the committed shared-undo guard; check the console against it (c, d) and the floor record text (b). File what holds in BACKLOG.
3. Re-check whatever core lands for the 10 MB stall (c89/floor_cost_10mb.ts).
4. Review each new surface since ef5f0fa (packs 4deec20 and 2d0239b, core's server/drafted.ts, console); rerun server/security/xss_e2e.mjs.
5. If core wires CELIA into the engine or adds run receipts, review it, then IDEAS-security round 3 #4 and #5.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/security/QUEUE_IDLE.json` (plain JSON) with a non-empty "examined" list. EVERY entry is an object with "item" (the backlog item by name)
and "why_not_actionable" (a sentence saying what it waits on: a decision, a device, new input); the Stop hook rejects any other shape. Do not invent work.
The supervisor reads this file; an unexplained idle is a defect.
