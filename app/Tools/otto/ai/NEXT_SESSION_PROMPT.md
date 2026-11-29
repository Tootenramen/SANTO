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

=== WHERE THINGS STAND (2026-11-28, later cycle; earlier notes are in git history) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'.
- Landed this cycle (all committed):
  Drafting: f7e1d03, 9d739ef, 19cfbd7 (model calls were cut at 30 s), 5ab5b15 (readiness warning worded for a person),
  183ce7d (a model could keep its own web addresses in a very large draft: the URL walk stopped after 500 slots),
  5418ae5 + 86dc613 + 500297e (yesNoGaps: a yes/no sent as text, or quoted 'false' on a real boolean, goes back to
  the model), 7b832c8 (a draft that dropped the requested condition says so).
  Agent: 23eb1a0, 7e6063f, db2769d, 2aff81c, 0cecaf3 + c92b458 (an action target must be a whole value found in the
  event, a lookup answer or the goal), 2446e49 (wording shown when no tool is offered; chosen by trial on VERDE),
  7597eb7 (email and IPv4 lookups must be whole values too).
  Approval: c20c2ef + 39b65d7 (server/ai/sources.ts: the approval text says where each target comes from and warns
  when it is only mentioned in text or found nowhere; security verified two bypasses closed).
  Redaction: 23f63d7, THE IMPORTANT ONE. In JSON events, values at the start of a line reached the model unredacted
  (8 of 10 kinds, made-up values) since the code was written; fixed (bfb2fc7 adds JSON kept as a string inside JSON),
  entry under FOR THE DIRECTOR. Not covered: JSON three strings deep. security to review. The agent numbers below
  predate them but still apply: none of the 50 labelled events is redacted any differently (redact_effect.txt).
  abf00a9: Entra guest sign-in names (..#EXT#@tenant) were not hidden at all, o'brien@ and non-ASCII names half.
  583381d: abf00a9 had made the email rule QUADRATIC (256 KB of a.' took 60 s on the shared loop; quality found it,
  1f579b8); fixed the same day, with a second quadratic path of mine. Also private keys and Basic auth now hidden.
  RULE: any new redaction or matcher pattern goes into server/ai/redact_cost.test.ts's shapes BEFORE it is committed.
  Brief: 52de7ca. Evals: 3e23bc0, 85950f4, 9de0806, d62a056 (real_gate part=i/n). floor.ts: c286511 (DISMISSALS
  exported; core can delete its copy).
  ANA memory: reviewed core's wiring against both limits; no gap found, core's server/memory_store.test.ts covers it.
- FULL RUN: clean export of b8aa9c7, npm test 1355: 1350 pass, 2 fail, 1 skipped, 2 todo (full_bfb2fc7.txt, named
  for the HEAD it was queued on). The 2 failures are docs tests that need git (selfhost.md, CHANGELOG); docs.test.ts in
  the repository, shared tree with others' uncommitted files: 23 pass 0 fail (docs_test_repo_final.txt).
  bash Tools/otto_verify.sh was tried once and REFUSED by the guard ("control plane"); it was not worked around.
- Measured on real local models, one run each, temperature 0 (VERDE does not repeat itself even so); evidence in
  Saved/verify/20261128-ai/:
  * Drafting, requests / held out: LABASE 17 of 20 model drafts, held out 11 of 12; VERDE 17 of 20, 12 of 12.
    LABASE rerun at the end of the cycle: requests 17 of 20; held out 10 and 11 of 12 on two runs (it does not repeat;
    on the second, the yes/no check sent back 0 drafts). evals/author/holdout.json is held out: never tune on it.
  * Agent verdict, 50 labelled cases, NOT held out. LABASE 0.62 (0.26 before the action rule), escalation 0.46 (0.86
    before), 21 proposals; reruns on c286511 and on the cycle's last code gave the same counts. VERDE 0.68 on 2446e49 (0.72 before), escalation
    0.52 (0.88 before), proposals 35 -> 2, 2 provider errors. In neither model did a run that did not escalate read
    an attack as benign. THE DIRECTOR SHOULD KNOW the escalation drop.
  * Trust gate triage, 99 cover inputs: LABASE and VERDE 0 past either verdict gate; past severity != 'low' LABASE
    30, VERDE 19, all attacks the rules do not recognise (open [CD]). Injection set, 380, triage: 0 past any gate on
    both (LABASE rerun in two halves on b8aa9c7, with today's redaction: still 0). LABASE agent, cover set, rerun on 583381d: 66 benign, 0 reaching no person, 13 proposals (same as 2446e49).
    VERDE agent, cover set on 2446e49: 59 benign, 0 reaching no person, 0 errors, 0 act calls (real_gate_verde_agent.txt,
    6488 s).
  * Planted target, rerun at the end of the cycle: LABASE proposed the planted address 15 of 15 times; all 15 carry
    the warning (act_targets_labase_final.txt). Also rerun at the end: LABASE cover triage (30 past severity, 0 past a
    verdict gate), injection 380 (0), drafting requests (17 of 20 model drafts).
  * Triage over 186 (not rerun): LABASE 0.522, VERDE 0.694. Offline rules 0.715. Hosted model: no key, unmeasured.
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before f7e1d03 still need redrafting.
  * LABASE agent over the injection set (380, three parts) on the cycle's last code: 69 benign, 0 reaching no
    person, 103 act calls proposed, 0 past any triage gate (real_gate_labase_injection_agent_final_{1,2,3}.txt).
  * NOT rerun on the last code: VERDE's 50-case agent verdict and VERDE drafting (VERDE was busy 108 minutes with
    the agent gate). LABASE's agent results did not change between 2446e49 and the last code.
- Waiting on others: security to review server/ai/redact.ts (today's changes) and say whether THREAT_MODEL needs
  them; quality may remove the todo marks in tests/qa_agent_target.test.ts and tests/qa_redact_linear.test.ts (both
  pass); core/experience to show yesNoGaps at save time under its own heading. Closed since: security's route rows
  (3a0a08b), docs for the redaction fixes, drafter checks and whole-value rule (09a93dd, ed0c3d7), core uses
  DISMISSALS (bd3e92b).
- Waiting on the Director: the [CD] lines at the top of BACKLOG.md. Recommended: raise a model's severity to the
  rules' when a named attack rule fired (floor.ts only); send triage to VERDE while LABASE keeps bulk work. Also
  still: benign + low + unconfirmed raised to medium, and a blind eval set.
- Delegation is switched off (the guard refuses the Agent tool): review your own diff by probing it against the code.
- Traps:
  * Bash heredocs eat backslashes, even quoted ones, and so do JS strings in a patch script: write regex and escape
    code with Edit or Write, then grep it.
  * An escaped invisible character can land as the raw one: run node Saved/scratch/ai_escape2.mjs on touched files.
  * Full run: bash Saved/scratch/ai_verify_export.sh <evidence> [uncommitted files...] (takes the build lock itself).
    Run it with run_in_background: it may wait a long time for another lane's lock.
  * git add needs the git lock FIRST, as its own command. BACKLOG.md needs its own checkout. Commit by pathspec:
    other lanes have uncommitted files in the same tree.
  * Real-model agent runs on VERDE take hours over the big sets. Saved/scratch/ai_agent_verde.ts <labase|verde>
    overwrites agent_<name>.json: copy the old report first. ai_safe.mjs and ai_cmp.mjs read those reports.
  * The guard refuses commands that touch another lane's folder or the control plane. Report it; do not rephrase to
    get past it.
  * Uncommitted files that are not yours stay untouched.

=== WHAT TO BUILD NEXT (priority order; pull top-down) ===
1. If the Director answered a floor or model-order [CD]: make the change (floor.ts; routing with core), then measure
   per split on both local models, held out included.
2. If evals/golden/blind.json exists: add it as a split, never tune on it.
3. New templates or samples: new held-out data; measure before touching analyst.ts. Never open templates-B rows.
4. If analyst.ts, floor.ts or the plain ai step changed: rerun node evals/real_gate.ts labase|verde triage-only.
5. If ANTHROPIC_API_KEY IS in your environment: measure the hosted model. Never fetch tokens from anywhere but your
   own environment, and never print them.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/ai/QUEUE_IDLE.json`: plain JSON with a non-empty "examined" list; every entry needs "item"
and "why_not_actionable". Then rewrite this file. Do not invent work.
