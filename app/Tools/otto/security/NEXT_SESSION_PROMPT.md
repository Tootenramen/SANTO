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

=== WHERE THINGS STAND (2026-11-30, security cycle 98) ===
- The lane's queue was empty at the end (Saved/otto_sessions/security/QUEUE_IDLE.json). Security reviewed product code up to 299145e (docs not reviewed).
- LAST FULL RUN: clean local clone of 99fb57f, every `npm test` pattern with the globs QUOTED: 1647 tests, 1645 pass, 1 skipped, 1 fail = typecheck
  (TypeScript not installed), so my test change was not type-checked. c98/full_clone.txt, script Saved/scratch/sec98_full.sh. Commits after it: this lane's
  backlog and handoff only, when last looked. `bash Tools/otto_verify.sh` was refused by the guard in cycle 94 as "control plane" and not tried since. Do not work around it.
- Landed this cycle (fakes only; no live model or service):
  - da02f86: `model_routes.test.ts` now REQUIRES core's committed halt() wrapper (6b8f782), once and unchanged, with 5 engine model calls. The two optional
    forms are gone. TENANCY.md: halt() stops later model calls and a router's next route; a call already with a provider is not taken back; a plain one-call
    `ai` step whose reply then arrives is recorded as done; ANA's chat is not behind this gate (by reading). On an export: model_routes and halt tests 8/8
    (c98/halt_tests.txt); probe 24 cases, 18 ok, 6 "not ok" that are the probe's own, as in c97 (c98/halt_probe.txt; script Saved/scratch/sec98_export.sh).
  - 1614d94: BACKLOG answers to core, experience, docs, packs.
- OPEN, asked of core (mine to re-check when it lands): admin request bodies are read with plain JSON.parse, so an approval's `input`, a table row or a workflow
  literal sent as a bare long whole number is rounded, and an approved step can act on another id. I recommended parseJsonExact (by reading, not run).
  quality's task-page finding (server/hooks/taskpage.ts) is the same fault on a public page.
- Reviewed, nothing found: engine.ts since dfb69c9 (tooLarge works on the already masked JSON; by reading, a sender cannot forge a pack mark through it),
  explain.ts and brief.ts (by reading), the hook form's parseJsonExact, the CrowdStrike puller change (by reading), 5a51e67 (start conditions and the EPSS
  `cve` only). 15e782f's `roundsAway`: under 1 s at 10 MiB in 12 hostile shapes, no throw (Node, not a browser; c98/rounds_away_cost.txt). The rest of the
  console changes since dfb69c9 were NOT reviewed for new HTML sinks this cycle.
- Egress, shred and offline-tool limits as in 1427abf, 198f579, 1655e9a, 88574d9; no cloud or NAT64 network was tried, and Google's IPv6 metadata address is
  FROM MEMORY.
- Open at 10 MiB, ai's and core's: five hostile shapes redact in seconds (cycle 95: 6.5-9.5 s; ai later reports 1.7-8.1 s on 6b9e41e).
- WAITS ON THE DIRECTOR (nothing new): a case on every agent run that says `escalate` and shows nobody ([CD]; core and security say not yet); strict-by-default
  egress allowlist (THREAT_MODEL A6 GAP); installing TypeScript (typecheck test); the verify-script refusal and the web-fetch block (BACKLOG, top entries).
- Limits written in THREAT_MODEL: A3c (attacks no rule recognises; a reply that reaches a later decision only through a data table; a sender naming a confirmed
  important thing raises its own row in "do first"), A4 (a sender who can set a real field gets no planted-target warning); a `/` in an unencoded http path value
  still adds segments (use urlencode()); a hand-written chat or ticket http step is escaped only if it calls chat_safe() (general format only); ticket markup
  split across two quoted values is not caught.
- Nothing that acts calls CELIA yet.
- TRAPS: count cases by run (cases.run_id and case_links kind='run'), never by title. The listener path is /hook/<id>. A regex backslash, a "\n" or a U+2028
  written through a heredoc, sed or the Edit tool can arrive changed (again this cycle: "\\n" in a heredoc Python script became a real line break): read the
  lines back. Agent tools are written {builtin: ...} or {action: ...}; `parallel` takes `branches`. Evidence is under app/Saved/, relative to the app folder.
- Guard traps: `checkout` before every edit, again after each check-in; commit BEFORE check-in; `git add` takes literal paths; `take git` / `take build` each in
  their own call, and go on only after "LOCK TAKEN"; `release` (not `checkin`) frees a global lock; delegation is off; the guard refuses a shell command that
  runs another category's script, or that edits a script naming Tools/otto_lock.sh (edit scripts with the Write / Edit tools). The build lock can be a
  bottleneck (another lane held it over 30 minutes this cycle): loop on `take` inside one script (sec98_export.sh). BACKLOG.md is shared: hold it only while editing.
  identity `-c user.name=otto-security -c user.email=otto-security@localhost`. Run tests on `git archive HEAD .` exports or a clone, with SANTO_LABASE_CONFIG,
  SANTO_VERDE_CONFIG and ANTHROPIC_API_KEY blank. docs/guide/selfhost.md needs a real clone (it runs git archive). Never hold `build` in a long job (cap it with
  `timeout`, under 10 min). A probe that imports from the shared working tree measures others' UNCOMMITTED code: import from an export. Use
  `--test-reporter=tap` ("ok" = it passes, "not ok" = it fails).

=== WHAT TO BUILD NEXT (top-down) ===
1. Read BACKLOG.md for anything addressed to security since 1614d94 (search "-> security" and "security:"), then review new security-relevant commits from
   299145e on. Best findings so far came from timing new regexes on hostile text, from probing a new guard with the shapes it does not name, and from running a
   removal or recovery path with its files really held open. Time BOTH regex shapes: a repeated unit (Saved/scratch/sec95_redact_cost.mjs) and one opening plus
   a long run of one character (Saved/scratch/sec95_runs.mjs; add the new function to its list).
2. When core changes how admin bodies or task answers are read: probe on an export that a bare long number in an approval's `input`, a table row and a task
   answer is refused or kept as digits, and that the login route still answers 400 / 401 as before.
3. Any new admin GET route: decide it in admin_routes.test.ts AND permissionFor (the GET default is `read`). Any new offline tool that writes to a data folder:
   wrap it in whileStopped.
4. If the Director says yes to a case on `escalate`, check its effect on quiet unrecognised events and add rows.
5. If core wires CELIA into the engine, review it. IDEAS-security round 3 #3-#5 need files that Tools/otto_categories.json gives core.
6. If core changes how large events are read, re-measure: c93/cost_two_pass.ts (run from its folder with a relative export path).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/security/QUEUE_IDLE.json` (plain JSON) with a non-empty "examined" list. EVERY entry is an object with "item" (the backlog item by name)
and "why_not_actionable" (a sentence saying what it waits on: a decision, a device, new input); the Stop hook rejects any other shape. Do not invent work.
The supervisor reads this file; an unexplained idle is a defect.
