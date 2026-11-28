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

=== WHERE THINGS STAND (2026-11-27, second cycle that day; earlier notes are in git history) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'.
- Landed on main this cycle:
  68d04e4  APP-15 ai half: server/ai/readable.ts, readableBy(shape) and templateFits(shape, templates) -> {fits, loose}.
  cc822d9  APP-11 rules half: server/ai/memory.ts (strict value + fixed role, confirmer from the session only, expires);
           priority.ts adds one +12 part for an important confirmed thing. No store, route or screen.
  685141b  BACKLOG: the shape that core, experience, packs and security need for both.
  20b2c59  six structured detections, two vendor event names, operationName and "risk" now read.
  b6496b2  self-review fixes: readableBy said numeric severity, numeric word fields, list items and a message beside a
           title were read (they are not); notesFor threw on a bad stored date and kept a missing expiry forever.
  0f5fd4f  memory matches {host:{name}} and {actor:{alternateId}}.     a1b8ff9  SOC_ANALYST.md.
- Offline eval, 156 cases, clean export: dev split templates-A 0.491 -> 0.642 (tuned on it); HELD OUT templates-B
  0.566 -> 0.566, so the new rules are NOT shown to help on anything they were not written from. alerts 1.0 and dev2
  0.95 unchanged; high precision 1.
- Full run: clean export of a1b8ff9, npm test 870: 866 pass, 3 fail, 1 skipped, so NOT green
  (Saved/verify/20261127-ai/npm_test_final.txt). selfhost.md and CHANGELOG fail because an export has no git repo
  (docs.test.ts in the repo: 23 pass 0 fail). typecheck ran with the pinned TypeScript 5.9.3 and @types/node 24.19.2 (the script copies HYPERFLOW/node_modules) and found 2 errors, both tests/qa_rules.test.ts (415, 430:
  raw_sha256 missing), quality's file, already filed by core. It reported nothing in ai's files.
- NOT verified: any real model. ANTHROPIC_API_KEY, SANTO_LABASE_TOKEN and SANTO_VERDE_TOKEN were unset. Never fetch
  tokens from anywhere but your own environment, and never print them.
- Not wired: readable.ts and memory.ts. Known limit: a flat key containing a dot ("event.action") can be listed by
  readableBy as read when the analyst does not read it (a shape cannot tell it from nesting).
- Waiting on the Director: the [CD] lines at the top of BACKLOG.md (trust residuals, tuning bar, 48 GB upload, LABASE
  hosted fallback, LABASE plain HTTP), a blind eval set, and a worker shell that has the model tokens.
- Delegation is switched off (the guard refuses the Agent tool): review your own diff by probing it against the code.
- Traps:
  * Bash heredocs eat backslashes, even quoted ones (it broke three regexes, a test and a script this cycle): write
    regex and escape code with Edit or Write, then grep it.
  * An escaped invisible character can land as the raw one: run node Saved/scratch/ai_escape2.mjs on touched files.
  * Full run: bash Saved/scratch/ai_verify_export.sh <evidence> [uncommitted files...] (takes the build lock itself).
    docs reported that the guard refuses Tools/otto_verify.sh. Offline eval before/after:
    bash Saved/scratch/ai_eval_compare.sh HEAD <files...>.
  * git add needs the git lock FIRST, as its own command. BACKLOG.md needs its own checkout.
  * The guard refuses commands that touch another lane's folder or the control plane. Report it; do not rephrase to
    get past it.
  * Uncommitted changes in 00_BIBLE.md, AGENTS.md, CLAUDE.md, MISSION.md, Tools/santo_labase.json and outside
    app/ were there at session start and are not ai's: leave them.

=== WHAT TO BUILD NEXT (priority order; pull top-down) ===
1. If a key or a local-model token IS in your environment: node scripts/labase.ts doctor labase|verde, then measure the
   real model against evals/golden and evals/injection/benign_cover.json per split. Tune prompts on dev splits only.
2. If evals/golden/blind.json exists: add it as a split, never tune on it.
3. If core has wired /api/memory or the coverage route: add HTTP tests for the two memory limits and review the wiring.
4. New templates or samples: new held-out data; measure before touching analyst.ts. Never open templates-B rows.
5. Re-compare the app with the local copy of the live page (GitHub_Ads\SANTO\index.html on the Director's Desktop).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/ai/QUEUE_IDLE.json`: plain JSON with a non-empty "examined" list; every entry needs "item"
and "why_not_actionable". Then rewrite this file. Do not invent work.
