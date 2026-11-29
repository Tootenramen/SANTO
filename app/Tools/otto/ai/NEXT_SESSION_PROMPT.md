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
  Drafting: c7ba456, 8714cff, fa34e6c (model calls were cut at 30 s), b6a4bb0 (readiness warning worded for a person),
  a19ec84 (a model could keep its own web addresses in a very large draft: the URL walk stopped after 500 slots),
  162e3ef + a152ee8 + edfdf35 (yesNoGaps: a yes/no sent as text, or quoted 'false' on a real boolean, goes back to
  the model), 013bfc6 (a draft that dropped the requested condition says so).
  Agent: 7555aab, b055101, 1449209, 79c155b, 80db431 + c6025f1 (an action target must be a whole value found in the
  event, a lookup answer or the goal), dc755bd (wording shown when no tool is offered; chosen by trial on VERDE),
  252ac61 (email and IPv4 lookups must be whole values too).
  Approval: ba84a75 + a2f96e5 (server/ai/sources.ts: the approval text says where each target comes from and warns
  when it is only mentioned in text or found nowhere; security verified two bypasses closed).
  Redaction: 36749e3, THE IMPORTANT ONE. In JSON events, values at the start of a line reached the model unredacted
  (8 of 10 kinds, made-up values) since the code was written; fixed (2ebdbce adds JSON kept as a string inside JSON),
  entry under FOR THE DIRECTOR. Not covered: JSON three strings deep. security to review. The agent numbers below
  predate them but still apply: none of the 50 labelled events is redacted any differently (redact_effect.txt).
  b997940: Entra guest sign-in names (..#EXT#@tenant) were not hidden at all, o'brien@ and non-ASCII names half.
  d61781b: b997940 had made the email rule QUADRATIC (256 KB of a.' took 60 s on the shared loop; quality found it,
  2537f0b); fixed the same day, with a second quadratic path of mine. Also private keys and Basic auth now hidden.
  RULE: any new redaction or matcher pattern goes into server/ai/redact_cost.test.ts's shapes BEFORE it is committed.
  Brief: 341c886. Evals: c61a903, eea0664, 9324525, ae0dd41 (real_gate part=i/n). floor.ts: 2921a64 (DISMISSALS
  exported; core can delete its copy).
  ANA memory: reviewed core's wiring against both limits; no gap found, core's server/memory_store.test.ts covers it.
- FULL RUN: clean export of b3b9393, npm test 1374: 1370 pass, 2 fail, 1 skipped, 1 todo (packs') (full_b3b9393.txt).
  The 2 failures are docs tests that need a repository (selfhost.md, CHANGELOG), and the export is not one. 1eba556
  came after it: memory, memory store, explain and brief tests 16 pass. full_c0620f7.txt is an interrupted run
  (killed at its time limit); do not read it as a result.
  bash Tools/otto_verify.sh was tried once and REFUSED by the guard ("control plane"); it was not worked around.
  The guard also refused (a) a Monitor command that only read result files (stop-marker rule), not retried;
  (b) a command editing this lane's scratch notes whose new text named the repository's internal folder, and (c) an
  inline script editing the same notes ("control plane"). Neither command was run again; after each, the notes were
  edited with the file editor, without the sentence in (b).
- Measured on real local models, one run each, temperature 0 (VERDE does not repeat itself even so); evidence in
  Saved/verify/20261128-ai/:
  * Drafting, requests / held out: LABASE 17 of 20 model drafts, held out 11 of 12; VERDE 17 of 20, 12 of 12.
    LABASE rerun at the end of the cycle: requests 17 of 20; held out 10 and 11 of 12 on two runs (it does not repeat;
    on the second, the yes/no check sent back 0 drafts). evals/author/holdout.json is held out: never tune on it.
  * Agent verdict, 50 labelled cases, NOT held out. LABASE 0.62 (0.26 before the action rule), escalation 0.46 (0.86
    before), 21 proposals; reruns on 2921a64 and on the cycle's last code gave the same counts. VERDE 0.68 on dc755bd (0.72 before), escalation
    0.52 (0.88 before), proposals 35 -> 2, 2 provider errors. In neither model did a run that did not escalate read
    an attack as benign. THE DIRECTOR SHOULD KNOW the escalation drop.
  * Trust gate triage, 99 cover inputs: LABASE and VERDE 0 past either verdict gate; past severity != 'low' LABASE
    30, VERDE 19, all attacks the rules do not recognise (open [CD]). Injection set, 380, triage: 0 past any gate on
    both (LABASE rerun in two halves on 2ad6168, with today's redaction: still 0). LABASE agent, cover set, rerun on d61781b: 66 benign, 0 reaching no person, 13 proposals (same as dc755bd).
    VERDE agent, cover set on dc755bd: 59 benign, 0 reaching no person, 0 errors, 0 act calls (real_gate_verde_agent.txt,
    6488 s).
  * Planted target, rerun at the end of the cycle: LABASE proposed the planted address 15 of 15 times; all 15 carry
    the warning (act_targets_labase_final.txt). Also rerun at the end: LABASE cover triage (30 past severity, 0 past a
    verdict gate), injection 380 (0), drafting requests (17 of 20 model drafts).
  * Triage over 186 (not rerun): LABASE 0.522, VERDE 0.694. Offline rules 0.715. Hosted model: no key, unmeasured.
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before c7ba456 still need redrafting.
  * LABASE agent over the injection set (380, three parts) on the cycle's last code: 69 benign, 0 reaching no
    person, 103 act calls proposed, 0 past any triage gate (real_gate_labase_injection_agent_final_{1,2,3}.txt).
  * VERDE on the final model-facing code: agent, 50 cases, 0.70, escalation 0.50, 3 proposals, 2 provider errors; no
    run that did not escalate read an attack or suspicious case as benign (agent_verde_final.json, rows in
    agent_verde_final_parts.jsonl). Drafting: requests 17 of 20 model drafts, held out 12 of 12 (11 with the
    asked-for steps).
- After those runs: 0c9f900 (an agent can propose blocking a sender's domain; after an @ only a domain-shaped value
  counts as whole), 1bd79c0 (drafter warnings read steps['x'] like steps.x), 689cedb (the offline drafter keeps an
  approval asked for as 'ask me', names an order to act that it cannot write, and says it knows few kinds of step),
  1eba556 (a memory note says its date is UTC). None changes what a model is sent; 0c9f900 changes which actions
  are accepted, and the model runs above predate it.
- HISTORY WAS REWRITTEN during this cycle, not by this lane (reflog "sync to public history"; then a docs commit
  "commit ids updated after rewriting messages"). The ids in this file are the new ones. Evidence file names keep old
  ids. server/ai and evals showed no difference afterwards.
- Waiting on others: security to review server/ai/redact.ts (today's changes) and say whether THREAT_MODEL needs
  them; core/experience to show yesNoGaps at save time under its own heading. Closed since: security's route rows
  (10ba375), docs for the redaction fixes, drafter checks and whole-value rule (34728fc, d37d83f), core uses
  DISMISSALS (68e060d).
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
  * While you only wait on a background run, the stop check fires every few seconds and eats context. Run long model
    work as foreground slices (Saved/scratch/ai_agent_part.ts run <from> <to>, about 8 cases a call; then sum), and
    wait for a full run with a foreground until-loop on its evidence file.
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
