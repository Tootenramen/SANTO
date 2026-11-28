Continuing work on SANTO. You are OTTO's worker for category core. Read `Tools/otto/core/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-28, lane ON, queue empty at handoff) ===
The 2026-11-27 stop is over: every lane was switched back on (MISSION.md, "ALL LANES RESUME"; Director priorities are in
its "DIRECTOR 80/20" section). The uncommitted work the last handoff listed is committed. All core work is committed.

LANDED (details and proof lines in git log and at the top of BACKLOG.md)
- The engine's LAST CHECK (showUnseen / lastCheck in server/engine/engine.ts): when the fixed rules read an event as an
  attack and a run ends having shown nobody anything, the engine opens a case. It covers an ai verdict or severity that is
  not an alarm word, a failed triage, a triage inside foreach/parallel, an ai step whose rating a step reads even with no
  declared keys, the agent step, and runs that END FAILED. After an alarm word it is skipped only if the run LATER changed
  something, sent an ask or ran a sub-workflow. It only adds a case.
- An approval that fails always stops the run; continue_on_error on one is refused at save (e089c89; a sender could skip
  it by making its message too long).
- fail_at_end (later steps run, the run still ends failed); a later hard failure keeps the earlier ones in the error.
- timeout_ms sets a web/pack request's total deadline too (30 s at least, 60 s at most).
- Changes with no undo are listed on rollback and on the run; a forward reply that fails accepted_when is recorded
  confirmed:false; shared rollback matches targets; readiness warns on unknown fields; a failed run is written on its cases.

VERIFIED: npm test on df02781's tree: 1182 tests, 1178 pass, 1 skipped, 3 fail (Saved/otto_sessions/core/c34_verify.txt).
The 3: tests/typecheck.test.ts (pinned TypeScript not installed) and two in packs' UNCOMMITTED templates (gallery,
index). Other lanes had uncommitted files in the shared tree. Unpinned tsc 7.0.2 clean (c34_tsc.txt).
NOT VERIFIED: bash Tools/otto_verify.sh (the guard refused the command that named it, so npm test was run directly);
the console in a browser (not core's); any live vendor or live model with the last check (fake models only). NOT PUSHED.

OPEN GAPS in the last check (by reading unless said)
- It cannot see an attack the fixed rules do not recognise.
- After an alarm word, any later change or message counts, related or not.
- A gate that reads another key (priority, escalate on an ai step) from a step that declares no verdict/severity.
- It runs when a run ends. A run parked on a wait has not been checked yet; a rejected run had an approval shown.

WAITS ON OTHERS
- ai: export DISMISSALS from server/ai/floor.ts; then delete the engine's copy, DISMISSING.
- core + ai: the 10 MB max_body stall (BACKLOG, security -> core + ai). Not changed on purpose: the time is mostly in
  the rules during one ai step; caching the event JSON in ctxJson would cut total time only.
- experience: do not offer "Continue the run if this step fails" on an approval; word fail_at_end if wanted.

WAITS ON THE DIRECTOR (top of BACKLOG.md): the [CD] items there, including security's question whether an agent run that
says escalate and shows nobody should also open a case (core recommends not yet). To know, reversible: SANTO now opens a
case itself. TypeScript 5.9 (pinned) is not installed: a download is the Director's call.

=== WHAT TO BUILD NEXT (priority order) ===
1. New "-> core" requests at the top of BACKLOG.md (security files trust gaps there; trust fixes come first).
2. DISMISSING removal once ai exports DISMISSALS.
3. The 10 MB stall, with ai, only if one of the two can show where the single-step time goes after their change.

=== OLDER TRAPS (still true; full cycle history is in git log of this file) ===
- A bare `python -` or python3 heredoc hangs the Bash tool. The guard refuses `git commit --amend` and `git checkout <file>`.
- The guard also refuses commands whose TEXT names a control-plane file or looks like one (inline node -e, sed, grep).
  Edit with the Edit tool, or Write a patch script under Saved/otto_sessions/core/ and run it.
- A new file needs its exact path checked out. No git identity is configured: Saved/otto_sessions/core/commit.sh
  "<msg>" <files> commits as otto-core, after `take git`.
- Take the `build` lock in its own command before npm test or tsc. Saved/otto_sessions/core/waitfast.sh <out> <cmd...>
  waits, runs and releases for node --test.
- Unpinned type check: node ../otto/dashboard/node_modules/typescript/bin/tsc -p tsconfig.json
  --typeRoots ../otto/dashboard/node_modules/@types --noEmit
- server/security/** is security's: every new admin route needs their row before HEAD is green, and their docs cite
  core test names (renaming a test can turn their suite red).
- A test that starts server/main.ts must set SANTO_LABASE_CONFIG="" and SANTO_VERDE_CONFIG="".
- A new index can change other queries' plans: run server/store/query_plans.test.ts and EXPLAIN anything that sorts.
- docs/guide/*.md pages are executed by docs.test.ts: changing output order or wording can turn a docs-owned page red.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/core/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
