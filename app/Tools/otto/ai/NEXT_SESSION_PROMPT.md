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

=== WHERE THINGS STAND (2026-11-29, second ai cycle of the day; earlier notes are in git history, last one at fdca4ba) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'.
- Landed this cycle (entry under FOR THE DIRECTOR; every leak shown with made-up values only):
  * d9c1c9d: the run explanation names a secret's limit, a missing or undeclared secret and a moved web address
    (experience's ask). server/ai/explain.test.ts, three of the messages from real engine runs.
  * 37bdc64: a rule gave up when its match held something already hidden (a cookie or quoted password beside a link
    with its own password went as written), and a "token=" right after a hidden key was never read. In the decoded
    reading overlapping matches are now hidden as one. Also: token=Bearer x / secret: SSWS x hid only the scheme word,
    and lower-case "bearer x" was not hidden. All of it maps back; only a credential label may stand for text that held
    another placeholder, because agent.ts refuses those as arguments. KEEP THAT RULE.
    This closes quality's surviving mutant and the not-mapping-back note in security's review.
  * 0fade22: a lower-case bearer value with no digit, after the Authorization header's name.
  * bd3962a: command-line passwords (plink/pscp, winrs, FreeRDP, cmdkey, schtasks, docker login, sqlcmd, openssl pass:,
    7z, zip, smbclient, lftp, htpasswd, echo | sudo -S, wget ftp/proxy), vendor key headers, GenieKey/Zoho, SendGrid,
    Teams webhooks, <add key="..Password">, pass=/pw= with a digit or symbol, link passwords holding ? or #.
    (Its message says 28 ordinary lines are unchanged; server/ai/redact_commands.test.ts holds 29.)
  * Still go as written: "the password is x", "password -> x", a bare "Authorization: x", OAuth ?code=, openssl -k,
    runas, a bare AWS secret key, "pass:", session ids, an unquoted '&', HTML entities, quoted-printable, base64, names
    of people and hosts, any program not named.
  * KNOWN TRADE (random input, not seen in real text): a wider hide can take a word naming a secret that is glued with
    no space to it, and a later rule then misses its value. Against the code at the start of the cycle, 200000 glued
    strings: 24 values newly readable, 1048 newly hidden, mapping back 2853 failures -> 0 (measured at 37bdc64).
  * Effect on real text: 37bdc64 and 0fade22 changed 0 of 19550 texts (evals, templates, packs, tests); bd3962a
    relabels one packs fixture. NOTHING IN evals/ IS REDACTED DIFFERENTLY, so the model numbers below stand.
  * Speed: 26066 repeated shapes none superlinear. Against the start of the cycle (Saved/scratch/ai_big.ts, median of
    3): 8 MiB of command lines naming those programs 1165 -> 1481 ms; 9 MiB, 300k keys, 570 -> 643 ms; 9 MiB of log
    lines 2120 -> 2118 ms. The large-event stall item is still core's.
  * A stack overflow existed in an UNCOMMITTED draft (a rescan that recursed over glued placeholders). The cost test
    had not reached it because only the decoded reading recursed. The test now runs every shape with a lead that forces
    the second reading; it fails on that draft.
- FULL RUN: clean export of fdca4ba, npm test 1428: 1425 pass, 2 fail, 1 skipped (Saved/verify/20261129-ai2/
  full_head.txt). The 2 failures are docs tests that need a repository (selfhost.md, CHANGELOG); the export is not one.
  Other lanes' later commits are not in it.
- bash Tools/otto_verify.sh: tried once, plainly, with the build lock; the guard refused it ("control plane"). Not
  worked around. Already under FOR THE DIRECTOR from other lanes.
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before c7ba456 still need redrafting.
- Waiting on others: security to review server/ai/redact.ts again (37bdc64, 0fade22, bd3962a; earlier ones reviewed);
  docs to add them and their limits; quality to re-point 4 stale mutants (redact-map-keeps-text, redact-no-rewrap,
  redact-second-reading, redact-kept-name); core/experience to show yesNoGaps at save time under its own heading.
  experience's "schedule tick needs a person" ask names ai too: the fix is a source filter in core's briefing.ts
  (priority.ts and analyst.ts never see the source, and any sender can copy the body's shape).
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
- Delegation is switched off (the guard refuses the Agent tool, as of the last try): review your own diff by probing it.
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
(This cycle ended that way: the 2026-11-29 second-cycle QUEUE_IDLE.json lists 13 examined items.)
