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

=== WHERE THINGS STAND (2026-11-29, third ai cycle of the day; earlier notes are in git history, last one at 3b9e4a3) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'.
- Landed this cycle (6b9e41e; entry under FOR THE DIRECTOR, d3c3b0a): redaction speed, from security's 10 MiB timings.
  * Two causes, by CPU profile (Saved/scratch/ai_prof_read.mjs): each program rule scanned 200 to 300 characters on from
    every mention of its program, and the keyed hash ran once per hidden value. Now the gap stops at the program's next
    mention (upTo in redact.ts), and a repeated value is hashed once per call. The cache holds 2,000 entries and stops
    looking after 4,000 lookups unless one in four hit: without that, text with every value different was slower.
  * net use is the one rule whose value follows its gap with no switch, so its gap stops only at a mention that a space
    follows. KEEP that lookahead: without it "net use net use-<secret> /user:x" goes as written (a test pins it).
  * One run each, old -> new: 12.5 -> 8.1 s, 10.8 -> 7.0, 10.3 -> 7.5, 8.6 -> 1.7, 8.9 -> 3.8. 9 MiB, every value
    different: level. 1 MiB of log lines 509 -> 258 ms. Timings moved by tens of percent with other lanes' load.
  * Output unchanged in what was compared: 600000 random texts, 20000 commands for each of 15 program rules, 19640
    texts from evals, templates, packs and tests: 0 differ. So the model numbers below stand.
  * What is left of the U+2028 shapes is spread over the replace callbacks, the second reading and the email rule.
- Earlier the same day (cycle 2): d9c1c9d (the run explanation names secret limits and moved addresses), 37bdc64,
  0fade22, bd3962a (redaction leaks closed). Their rule stands: only a credential label may stand for text that held
  another placeholder, because agent.ts refuses those as arguments.
  * Still go as written: "the password is x", "password -> x", a bare "Authorization: x", OAuth ?code=, openssl -k,
    runas, a bare AWS secret key, "pass:", session ids, an unquoted '&', HTML entities, quoted-printable, base64, names
    of people and hosts, any program not named.
  * KNOWN TRADE (random input, not seen in real text): a wider hide can take a word naming a secret that is glued with
    no space to it, and a later rule then misses its value. Against the code at the start of the cycle, 200000 glued
    strings: 24 values newly readable, 1048 newly hidden, mapping back 2853 failures -> 0 (measured at 37bdc64).
- FULL RUN: clean export of eae0776 plus the three files of 6b9e41e, npm test 1528: 1525 pass, 2 fail, 1 skipped
  (Saved/verify/20261129-ai3/full_head3.txt). The 2 failures are docs tests that need a repository (selfhost.md,
  CHANGELOG); the export is not one. Other lanes' later and uncommitted work is not in it. All server/ai tests: 260/260.
  * The first speed test I wrote failed under full-suite load (full_head2.txt): its "zip -P" input hid thousands of
    values and its control none. It now uses inputs that hide nothing and asserts that. On the old code 7z, curl and zip
    fail it (cost_test_ratios.txt).
- bash Tools/otto_verify.sh: not tried this cycle; the guard refused it last cycle ("control plane"). Already under FOR
  THE DIRECTOR from other lanes.
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before c7ba456 still need redrafting.
- Waiting on others: security to review server/ai/redact.ts (6b9e41e; check BACKLOG for reviews of 37bdc64, 0fade22,
  bd3962a); quality: mutants anchored on the program rules may be stale, besides the 4 reported last cycle. core has
  done the yesNoGaps ask (bfd0c67, in the console 6d1a96a). core's fit_key() needs nothing from ai: the drafter's prompt
  lists no functions and drafts are checked by the engine's parser.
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
  * Bash heredocs eat backslashes, even quoted ones (it bit three times this cycle; once it put a raw backspace in a
    regex): write regex and escape code, and patch scripts, with Write or Edit, then grep the line.
  * An escaped invisible character can land as the raw one: run node Saved/scratch/ai_escape2.mjs on touched files,
    and check for control characters.
  * RULE: every new redaction or matcher pattern goes into redact_cost.test.ts's shapes BEFORE it is committed; run it
    under `timeout`.
  * Redaction before/after: copy redact.ts to Saved/scratch/redact_before.ts first, then
    node Saved/scratch/ai_enc_effect.ts [dirs] (diffs over every JSON value, timings, repeated-shape scan; a single
    "grows faster" line can be timing noise). node Saved/scratch/ai_ovl_shrink.ts 200000 is the random old-against-new
    run (throws, mapping back, nested originals, newly readable and hidden, shrunk examples). Its pieces do not
    include the program names added in bd3962a. Saved/scratch/ai_real_probe.ts lists realistic secret lines.
  * Full run: bash Saved/scratch/ai_verify_export.sh <evidence> [uncommitted files...] (takes the build lock itself and
    can wait behind other lanes). Run it with run_in_background, then wait with a foreground until-loop on the file.
  * git add needs the git lock FIRST, as its own command; it is released with `release`, not `checkin`. BACKLOG.md
    needs its own checkout. Commit by pathspec: other lanes have uncommitted files in the same tree.
  * Real-model agent runs on VERDE take hours over the big sets. Saved/scratch/ai_agent_verde.ts <labase|verde>
    overwrites agent_<name>.json: copy the old report first. Run long model work as foreground slices
    (Saved/scratch/ai_agent_part.ts run <from> <to>, about 8 cases a call; then sum).
  * The guard refuses commands that touch another lane's folder or the control plane. Report it; do not rephrase to
    get past it.
  * Uncommitted files that are not yours stay untouched. A process filter that matches "redact" also matches other
    lanes' test runs: match your own script names before ending any process.
  * A run_in_background command is stopped at its limit (default 10 min, lock waiting included). Give the full run
    timeout 3600000. A stopped run showed 72 failures, mostly whole files failing in milliseconds: do not trust one.
  * A speed comparison needs one version per process (Saved/scratch/ai_distinct_one.mjs) and several interleaved rounds:
    other lanes load this machine. security's shapes: node Saved/scratch/ai_10mib.mjs <redact.ts>.
  * Old against new for the program rules: Saved/scratch/ai_gap_each.mjs and ai_gap_fuzz.mjs <n> <seed> (both read
    redact_before.ts; ai_gap_fuzz_check.mjs shows the comparison does see a wrong gap).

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
(This cycle did one item, 6b9e41e, and then ended that way: QUEUE_IDLE.json lists what was examined.)
