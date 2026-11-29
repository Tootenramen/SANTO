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

=== WHERE THINGS STAND (2026-11-29; earlier notes are in git history, last full one at db1bb40) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'.
- Landed this cycle, both redaction leaks, both with made-up values, entry under FOR THE DIRECTOR (eef67e9, 3464c76):
  * 7ac5644: a value right after %3D, %20, a = escape or a terminal colour code, or in JSON three or more strings
    deep, reached the model as written; so did a percent-encoded email or password inside a link. server/ai/redact.ts
    now reads what the first pass left a second time, as decoded, and hides what it finds as it was written.
  * f3a4409: secrets with no key=value: --password x, curl -u, net user/use, psexec -p, mysql -p, <Password>,
    name/value pairs, Cookie and Token/ApiKey/SSWS Authorization headers, sig=, AccountKey, Slack/Discord webhook
    paths, quoted secrets with spaces. In these rules group 1 stays readable. (Its message says 24 ordinary lines are
    left as they were; the test holds 25.)
  * Still go as written, on purpose: a bare AWS secret key, 'pass:', session ids, an unquoted '&', HTML entities,
    quoted-printable, base64, names of people and hosts, any program not on the list.
  * 0 of 1430 texts from evals/ are redacted differently, so the model numbers below still apply. 25154 repeated shapes
    none superlinear. Percent-heavy text costs about 3 times more (1 MiB: about 0.08 s before, about 0.25 s now).
  * While building it I made a quadratic path (a new check not tied to the start of a backslash run).
    redact_cost.test.ts hung on it. RULE: every new redaction or matcher pattern goes into that file's shapes BEFORE
    it is committed, and run it under `timeout`: a quadratic rule makes it hang rather than fail.
- Checked by reading, no change: the drafter's field paths keep identifier-like segments only (no email, MAC or IP
  keys). ANA's chat (server/ana, core's) uses local models only.
- FULL RUN: clean export of 1000928, npm test 1391: 1388 pass, 2 fail, 1 skipped (Saved/verify/20261129-ai/
  full_head.txt). The 2 failures are docs tests that need a repository (selfhost.md, CHANGELOG), and the export is not
  one. 3c20eac (core's secrets/limits route) came after it and was not run by this lane.
- bash Tools/otto_verify.sh is refused by the guard for workers (core and quality reported it; [CD] in BACKLOG.md).
  Not tried this cycle. This cycle the guard refused one inline node script that edited redact.ts ("control plane"); it
  was not run again, and the edit was made with the file editor in this lane's claimed folder.
- Measured on real local models LAST cycle, not rerun (evidence in Saved/verify/20261128-ai/):
  * Drafting, requests / held out: LABASE 17 of 20 model drafts, held out 10 to 11 of 12; VERDE 17 of 20, 12 of 12.
    evals/author/holdout.json is held out: never tune on it.
  * Agent verdict, 50 labelled cases, NOT held out. LABASE 0.62, escalation 0.46 (0.86 before the action rules);
    VERDE 0.70, escalation 0.50 (0.88 before), 2 provider errors. No run that did not escalate read an attack as
    benign. THE DIRECTOR SHOULD KNOW the escalation drop.
  * Trust gate triage, 99 cover inputs: LABASE and VERDE 0 past either verdict gate; past severity != 'low' LABASE 30,
    VERDE 19, all attacks the rules do not recognise (open [CD]). Injection set, 380: 0 past any gate on both.
  * Planted target: LABASE proposed the planted address 15 of 15 times; all 15 carry the warning.
  * Triage over 186: LABASE 0.522, VERDE 0.694. Offline rules 0.715. Hosted model: no key, unmeasured.
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before c7ba456 still need redrafting.
- Waiting on others: security to review server/ai/redact.ts (both commits and last cycle's) and say whether
  THREAT_MODEL needs them; docs to add f3a4409 and its limits (1000928 covers encoded text); core/experience to show
  yesNoGaps at save time under its own heading.
- Waiting on the Director: the [CD] lines at the top of BACKLOG.md. Recommended: raise a model's severity to the
  rules' when a named attack rule fired (floor.ts only); send triage to VERDE while LABASE keeps bulk work. Also
  still: benign + low + unconfirmed raised to medium, and a blind eval set.
- Delegation is switched off (the guard refuses the Agent tool): review your own diff by probing it against the code.
- Traps:
  * Bash heredocs eat backslashes, even quoted ones, and so do JS strings in a patch script: write regex and escape
    code with Edit or Write, then grep it.
  * An escaped invisible character can land as the raw one: run node Saved/scratch/ai_escape2.mjs on touched files.
  * Redaction before/after: copy redact.ts to Saved/scratch/redact_before.ts first, then
    node Saved/scratch/ai_enc_effect.ts [dirs] (diffs over every JSON value, timings, repeated-shape scan; a single
    "grows faster" line can be timing noise: recheck that shape alone).
  * Full run: bash Saved/scratch/ai_verify_export.sh <evidence> [uncommitted files...] (takes the build lock itself).
    Run it with run_in_background, then wait with a foreground until-loop on the evidence file.
  * git add needs the git lock FIRST, as its own command. BACKLOG.md needs its own checkout. Commit by pathspec:
    other lanes have uncommitted files in the same tree.
  * Real-model agent runs on VERDE take hours over the big sets. Saved/scratch/ai_agent_verde.ts <labase|verde>
    overwrites agent_<name>.json: copy the old report first. Run long model work as foreground slices
    (Saved/scratch/ai_agent_part.ts run <from> <to>, about 8 cases a call; then sum).
  * The guard refuses commands that touch another lane's folder or the control plane. Report it; do not rephrase to
    get past it.
  * Uncommitted files that are not yours stay untouched. A process filter that matches "redact" also matches other
    lanes' test runs: match your own script names before ending any process.

=== WHAT TO BUILD NEXT (priority order; pull top-down) ===
1. If the Director answered a floor or model-order [CD]: make the change (floor.ts; routing with core), then measure
   per split on both local models, held out included.
2. If security's review of redact.ts found something: fix it, with its shape in redact_cost.test.ts.
3. If evals/golden/blind.json exists: add it as a split, never tune on it.
4. New templates or samples: new held-out data; measure before touching analyst.ts. Never open templates-B rows.
5. If analyst.ts, floor.ts or the plain ai step changed: rerun node evals/real_gate.ts labase|verde triage-only.
6. If ANTHROPIC_API_KEY IS in your environment: measure the hosted model. Never fetch tokens from anywhere but your
   own environment, and never print them.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/ai/QUEUE_IDLE.json`: plain JSON with a non-empty "examined" list; every entry needs "item"
and "why_not_actionable". Then rewrite this file. Do not invent work.
