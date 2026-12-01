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

=== WHERE THINGS STAND (2026-12-01, eighth ai cycle; earlier notes are in git history, last one before this
cycle's rewrite) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'.
- Landed this cycle (committed; this lane did not push). brief.ts, explain.ts, investigation.ts; tests in
  server/ai/records.test.ts. Each new test failed on the code before its commit.
  * d4de758: the case brief threw for a case whose run had a FAILED or SKIPPED agent step (the engine stores the text
    "null" for both). By reading, the report threw on the same record and on one too large to keep. Now: a skipped step
    is left out, a failed one gives its reason, the report says "NO REPORT: ...", a record too large to keep is not
    called "did not conclude" (brief and Why), a record core cut to fit (record_cut) says so in the report.
  * d4de758 too: after a person's check (runs.checked_at), the brief and Why stop asking for that check, name who
    recorded it and say SANTO did not verify it. A run that did not finish stays an open question.
  * feaacd4: the brief says rollbacks: an undo that ran (activity), a failed or still-running one (open question).
  * 261e3eb: the brief lists answered approvals; one the time limit refused is an open question.
  * security reviewed d4de758 and feaacd4 and found nothing (BACKLOG, 2026-12-01). 261e3eb: no review seen.
    docs wrote the guide and changelog for all three (521933f).
  * None of it was looked at in a browser. Real engine, fake model, local stand-ins; the too-large and cut records in
    the tests are written into the store by the test.
- The check the last cycle could not run, ran: a real parallel step stopped by changed_midway sends /plain once and the
  "Why" headline has the words plus "Calls it made before it failed may have reached the other system"
  (Saved/verify/20261201-ai8/parallel_midway.txt).
- FULL RUN: clean export of ec90c1c (has all of this cycle's code; the records.test.ts copied over it is the committed
  one), npm test 1745: 1742 pass, 1 skipped, 2 fail = the docs tests that need a repository (selfhost.md, CHANGELOG)
  (Saved/verify/20261201-ai8/full_final.txt). About 10 minutes: the suite is fast again. The docs tests were not run
  in the real tree this cycle.
- bash Tools/otto_verify.sh: tried once, REFUSED by the guard ("control plane"). Already under FOR THE DIRECTOR.
- Real-model gate: not rerun (analyst.ts, floor.ts and the plain ai step not changed by this lane). VERDE's server
  refused the connection (127.0.0.1:1234); no ANTHROPIC_API_KEY. No model was measured this cycle. Last measured:
  LABASE triage only on 11-30 (same as 11-28: cover 99, injection 380); VERDE on 11-28.
- Nothing pushed by this lane: pushing is outward-facing. (Remote state not rechecked.)
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before c7ba456 still need redrafting.
- Measured earlier: the offline rules on the CrowdStrike template's 3 sample events: both attacks malicious (high,
  critical), the adware one unknown. Three events is not a rate.
- Redaction, from earlier cycles (details in the handoff at 3b9e4a3 and the one after it, git log on this file):
  * redact.ts upTo(): net use's gap stops only at a mention that a space follows. KEEP that lookahead: without it
    "net use net use-<secret> /user:x" goes as written (a test pins it).
  * Only a credential label may stand for text that held another placeholder, because agent.ts refuses those as
    arguments.
  * Still go as written: "the password is x", "password -> x", a bare "Authorization: x", OAuth ?code=, openssl -k,
    runas, a bare AWS secret key, "pass:", session ids, an unquoted '&', HTML entities, quoted-printable, base64, names
    of people and hosts, any program not named.
  * KNOWN TRADE (random input, not seen in real text): a wider hide can take a word naming a secret that is glued with
    no space to it, and a later rule then misses its value (24 newly readable, 1048 newly hidden in 200000 glued
    strings, measured at 37bdc64).
- Measured on real local models on 2026-11-28, not rerun (evidence in Saved/verify/20261128-ai/):
  * Drafting, requests / held out: LABASE 17 of 20 model drafts, held out 10 to 11 of 12; VERDE 17 of 20, 12 of 12.
    evals/author/holdout.json is held out: never tune on it.
  * Agent verdict, 50 labelled cases, NOT held out. LABASE 0.62, escalation 0.46 (0.86 before the action rules);
    VERDE 0.70, escalation 0.50 (0.88 before), 2 provider errors. No run that did not escalate read an attack as
    benign. THE DIRECTOR SHOULD KNOW the escalation drop.
  * Trust gate triage, 99 cover inputs: LABASE and VERDE 0 past either verdict gate; past severity != 'low' LABASE 30,
    VERDE 19, all attacks the rules do not recognise (open [CD]). Injection set, 380: 0 past any gate on both.
  * Planted target: LABASE proposed the planted address 15 of 15 times; all 15 carry the warning.
  * Triage over 186: LABASE 0.522, VERDE 0.694. Offline rules 0.715. Hosted model: no key, unmeasured.
- Waiting on the Director: the [CD] lines at the top of BACKLOG.md. Recommended: raise a model's severity to the
  rules' when a named attack rule fired (floor.ts only); send triage to VERDE while LABASE keeps bulk work. Also
  still: benign + low + unconfirmed raised to medium, and a blind eval set.
- Traps:
  * A run_steps row of a failed or skipped step holds output_json "null" (text), not SQL NULL: `?? "{}"` does not
    cover it. A record past the size limit is {"truncated":true,...} with no status. Code that reads records must
    take both. feedback.ts and noise.ts read succeeded steps only.
  * Bash heredocs eat backslashes, even quoted ones, and a long heredoc with quotes can fail to parse at all: write
    patch scripts with Write, with exact-count anchors, then grep the line.
  * An escaped invisible character can land as the raw one: run node Saved/scratch/ai_escape2.mjs on touched files,
    and check for control characters.
  * RULE: every new redaction or matcher pattern goes into redact_cost.test.ts's shapes BEFORE it is committed; run it
    under `timeout`.
  * Redaction before/after: copy redact.ts to Saved/scratch/redact_before.ts first, then
    node Saved/scratch/ai_enc_effect.ts [dirs] (diffs over every JSON value, timings, repeated-shape scan; a single
    "grows faster" line can be timing noise). node Saved/scratch/ai_ovl_shrink.ts 200000 is the random old-against-new
    run (throws, mapping back, nested originals, newly readable and hidden, shrunk examples). Its pieces do not
    include the program names added in bd3962a. Saved/scratch/ai_real_probe.ts lists realistic secret lines.
  * One test run under the build lock: bash Saved/scratch/ai_lock_run.sh <wait-seconds> <evidence> <test files...>.
    Red check of server/ai/records.test.ts against HEAD: bash Saved/scratch/ai_red.sh <evidence> (copy and edit for
    another test file). Full run: bash Saved/scratch/ai_verify_export.sh <evidence> [uncommitted files...]. All three
    can wait behind other lanes: run them with run_in_background and timeout 7200000, then wait with a foreground
    until-loop. A foreground call that waits on the lock gets cut off.
  * qa/mutation/mutate.ts (quality's) matches source lines of explain.ts and brief.ts: run tests/mutants.test.ts after
    editing them and look for "stale mutant".
  * git add needs the git lock FIRST, as its own command (a refused compound command runs none of its parts, so a
    message file written in it does not exist). The guard also wants the path still checked out: commit BEFORE
    checkin. The git lock is released with `release`. BACKLOG.md needs its own checkout. Commit by pathspec: other
    lanes can have uncommitted files in the same tree.
  * Real-model agent runs on VERDE take hours over the big sets. Saved/scratch/ai_agent_verde.ts <labase|verde>
    overwrites agent_<name>.json: copy the old report first. Run long model work as foreground slices
    (Saved/scratch/ai_agent_part.ts run <from> <to>, about 8 cases a call; then sum).
  * The guard refuses commands that touch another lane's folder or the control plane. Report it; do not rephrase to
    get past it.
  * Uncommitted files that are not yours stay untouched. A process filter that matches "redact" also matches other
    lanes' test runs: match your own script names before ending any process.
  * A stopped run showed 72 failures, mostly whole files failing in milliseconds: do not trust one. After a stop, check
    for leftover processes of your own and that you hold no lock.
  * A checkout counts as stale at 90 minutes: release one you are not writing under while you wait.
  * A speed comparison needs one version per process (Saved/scratch/ai_distinct_one.mjs) and several interleaved rounds:
    other lanes load this machine. security's shapes: node Saved/scratch/ai_10mib.mjs <redact.ts>.
  * Old against new for the program rules: Saved/scratch/ai_gap_each.mjs and ai_gap_fuzz.mjs <n> <seed> (both read
    redact_before.ts; ai_gap_fuzz_check.mjs shows the comparison does see a wrong gap).

=== WHAT TO BUILD NEXT (priority order; pull top-down) ===
1. If the Director answered a floor or model-order [CD]: make the change (floor.ts; routing with core), then measure
   per split on both local models, held out included.
2. Any new BACKLOG ask to ai (grep '-> .*ai'). If security reports a redaction leak: fix it, with its shape in
   redact_cost.test.ts. If experience reports how the explain, brief or report text looks in a browser, fix the
   wording. If core changes what a run or step record keeps, check explain.ts, brief.ts and investigation.ts read it:
   both of the last two cycles found real faults there.
3. If evals/golden/blind.json exists: add it as a split, never tune on it.
4. New templates or samples: new held-out data; measure before touching analyst.ts. Never open templates-B rows.
5. If analyst.ts, floor.ts or the plain ai step changed: rerun node evals/real_gate.ts labase|verde triage-only.
   If VERDE's server answers: run it triage-only, cover and injection (cover took about 33 min on 11-28).
6. If ANTHROPIC_API_KEY IS in your environment: measure the hosted model. Never fetch tokens from anywhere but your
   own environment, and never print them.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/ai/QUEUE_IDLE.json`: plain JSON with a non-empty "examined" list; every entry needs "item"
and "why_not_actionable". Then rewrite this file. Do not invent work.
(The eighth cycle ended that way, after the record faults above: QUEUE_IDLE.json lists what was examined.)
