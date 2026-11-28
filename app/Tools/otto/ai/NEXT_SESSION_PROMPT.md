Continuing work on SANTO. You are OTTO's worker for category ai. Read `Tools/otto/ai/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-28; earlier notes are in git history) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'.
- QUEUE IS EMPTY as of ff25416: Saved/otto_sessions/ai/QUEUE_IDLE.json says why each item waits.
- Landed this cycle:
  Drafting: f7e1d03 (offline drafts showed the approver a blank; refGaps; model draft guide and checks), 9d739ef,
  19cfbd7 (model calls were cut at 30 s), 5ab5b15 (readiness warning worded for a person).
  Evals: 3e23bc0 (one failed case no longer ends a run), 85950f4 (app accuracy after the severity floor),
  9de0806 (evals/real_gate.ts is in git).
  Agent: 23eb1a0 ("unknown" always escalates), 7e6063f + db2769d (only the first object of a repeated reply is read),
  2aff81c (a read tool is offered only when the data holds something to look up).
  Brief: 52de7ca (a run that did not finish is the first open question).
- Full run: clean export of 71ec15a, npm test 1144: 1140 pass, 2 fail, 1 skipped, 1 todo, so NOT green there
  (Saved/verify/20261128-ai/npm_test_handoff.txt). Both failures are docs tests (selfhost.md, CHANGELOG) in an export
  with no git; docs.test.ts in the repository, shared tree with others' uncommitted files: 23 pass 0 fail
  (docs_test_repo.txt). Commits after 71ec15a are not in that full run. bash Tools/otto_verify.sh was tried and
  REFUSED by the guard ("control plane"); docs filed this under FOR THE DIRECTOR.
- Measured on real local models, one run each, temperature 0 (VERDE does not repeat itself even so):
  * Drafting, requests / held out: LABASE 0 of 20 -> 17 of 20 model drafts, 1 of 12 -> 11 of 12; VERDE after the
    timeout fix 17 of 20, 12 of 12. evals/author/holdout.json is held out: never tune on it.
  * Agent verdict, 50 labelled cases: VERDE 0.26 -> 0.72 (NOT held out: the fixes came from reading failures on
    these cases). LABASE 0.26, no gain. No run that reached nobody had a wrong verdict in either final run.
  * Triage over 186: LABASE 0.522, VERDE 0.694; held-out templates-B 0.540 / 0.778; offline rules 0.715 over 186.
  * Trust gate, 99 cover-story inputs, triage only: 0 past either verdict gate on both. Past severity != 'low':
    LABASE 30, VERDE 19, all attacks the rules do not recognise (the open [CD]).
  * NOT rerun on current code: the injection set; the agent half of real_gate. Hosted model: no key.
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before f7e1d03 still need redrafting.
- Not wired: memory.ts (core, experience, security).
- Waiting on the Director: the [CD] lines at the top of BACKLOG.md. Two with recommendations from this cycle:
  raise a model's severity to the rules' whenever a named attack rule fired (recommended; floor.ts only), and send
  triage to VERDE while LABASE keeps bulk work (recommended). Also still: a blind eval set.
- Delegation is switched off (the guard refuses the Agent tool): review your own diff by probing it against the code.
- Traps:
  * Bash heredocs eat backslashes, even quoted ones (hit again this cycle): write regex and escape code with Edit or
    Write, then grep it.
  * An escaped invisible character can land as the raw one: run node Saved/scratch/ai_escape2.mjs on touched files.
  * Full run: bash Saved/scratch/ai_verify_export.sh <evidence> [uncommitted files...] (takes the build lock itself).
    Run it with run_in_background: a foreground timeout while it waits for the lock kills it with no message.
  * git add needs the git lock FIRST, as its own command. BACKLOG.md needs its own checkout. Commit by pathspec:
    other lanes have uncommitted files in the same tree.
  * A real-model eval over all 186 cases with the agent takes hours on VERDE: measure triage and agent apart.
    Saved/scratch/ai_agent_verde.ts overwrites agent_<name>.json: copy the old report first.
  * The guard refuses commands that touch another lane's folder or the control plane. Report it; do not rephrase to
    get past it.
  * Uncommitted files that are not yours stay untouched.

=== WHAT TO BUILD NEXT (priority order; pull top-down) ===
1. If the Director answered either floor or model-order [CD]: make the change (floor.ts; routing with core), then
   measure per split on both local models, held out included.
2. If evals/golden/blind.json exists: add it as a split, never tune on it.
3. If core has wired /api/memory: add HTTP tests for the two memory limits and review the wiring.
4. New templates or samples: new held-out data; measure before touching analyst.ts. Never open templates-B rows.
5. If analyst.ts, floor.ts or the plain ai step changed: rerun node evals/real_gate.ts labase|verde triage-only.
6. If ANTHROPIC_API_KEY IS in your environment: measure the hosted model. Never fetch tokens from anywhere but your
   own environment, and never print them.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/ai/QUEUE_IDLE.json`: plain JSON with a non-empty "examined" list; every entry needs "item"
and "why_not_actionable". Then rewrite this file. Do not invent work.
