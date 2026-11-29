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

=== WHERE THINGS STAND (2026-11-29, security cycle 95) ===
- The lane's queue was empty at the end (Saved/otto_sessions/security/QUEUE_IDLE.json). Security's work reaches 3caacf4, plus this handoff.
- LAST FULL RUN: clean local clone of 75aaea7, `npm test`: 1492 tests, 1490 pass, 1 skipped, 1 fail = typecheck (TypeScript not installed). c95/full_run.txt.
  Cycle 94 saw the guard REFUSE `bash Tools/otto_verify.sh` as "control plane" (recorded for the Director; not tried again in 95). Do not work around it.
- Cycle 95: committed server/security/chat_escape_refs.test.ts (53ebecd) and a THREAT_MODEL A3 bullet on event text in ticket markup (4012b94). Core fixed security's
  three reference-link spellings and the mention-after-punctuation gap in the general chat escape (be2e8e5) while the test was still being written. The `servicenow`
  escape's square cost (64,000 spaces 4.6 s) was found by quality first; core fixed it (792dd10). `jira` / `gitlab` formats, the dry-run placeholder (6f47ab6) and
  `clip` (cbaf098): nothing found by reading.
- Speed, measured: redaction 696 repeated shapes, slowest 250 ms at 256,000 chars, under 1 s at 1 MiB; at 10 MiB five hostile shapes take 6.5-9.5 s
  (c95/redact_10mib.txt; sent to ai and core; core had measured 0.7-1.8 s on ordinary-looking shapes and is not changing the ai step). One opening plus a long run of
  ONE character: 52,488 inputs over 18 functions at 20,000, the five that took 8 ms or more grew no faster than the text at 100,000 (c95/runs_20000.txt).
- COMMIT IDS: another session replaced local history at 2026-11-28 23:42 ("sync to public history") and docs updated ids (36913b5). Older ids in local
  evidence files may not resolve; THREAT_MODEL's were updated by that commit.
- Landed by security in cycle 94: a secret can be limited (vault accepts source:<id>; offline tool server/security/scopesecret.ts); posture finds a stored secret
  sent over plain http (workflow, poll source, pack setting); admin-only rules for GET /api/memory and GET /api/secrets/limits in permissionFor (an unknown GET
  defaults to `read`; only unknown writes default to admin); route rows for the new routes.
- Reviewed and verified closed: both late run endings (core 2fbf86d + ebe94a8; security found the interrupted-`parallel` case); confirmed facts (APP-11: security
  approved the routes with four conditions, core 6e3d70b meets them); a gate on any model key counts for the last check (7d98a28); the chat escaper's quadratic
  pattern (security found it before it shipped in any pack; f5ca5ad); `?` / `#` in an http path value cut the author's path, so a DELETE of an item's sessions
  deleted the item (security found it; 927fc03); event text read as chat markup, for what ships (packs' finding; all five chat pack actions escape, shipped raw
  steps use chat_safe(); Slack probe sends it escaped); 18 templates' "NOT judged" change only added case steps (c94/template_steps.txt).
- Redaction (ai asked for review): 1380 repeated shapes none faster-than-linear; 40,000 random inputs none threw; 6534 planted address/email placements none sent
  as written; 354 inputs do not map back (nested placeholder; no security effect found; told ai). ai's own list of what still goes unredacted stands.
- NOT verified: no live chat service, vendor API or real model was called by security. No chat service's formatting rules were checked against its own pages.
- WAITS ON THE DIRECTOR: a case on every agent run that says `escalate` and shows nobody ([CD]; core and security say not yet); strict-by-default egress
  allowlist (THREAT_MODEL A6 GAP); installing TypeScript (typecheck test); the verify-script refusal and the web-fetch block (BACKLOG, top entries).
- Open, core's: a hook raised to 10 MB lets one event stall the loop (worst shape, 600k keys: 4.2 s on 3dadb17, one run; was 4.7 s).
- Limits written in THREAT_MODEL: A3c (attacks no rule recognises; a reply that reaches a later decision only through a data table; a sender naming a confirmed
  important thing raises its own row in "do first"), A4 (a sender who can set a real field gets no planted-target warning); a `/` in an unencoded http path value
  still adds segments (use urlencode()); a hand-written chat or ticket http step is escaped only if it calls chat_safe() (general format only); ticket markup
  split across two quoted values is not caught.
- Nothing that acts calls CELIA yet.
- TRAPS: count cases by run (cases.run_id and case_links kind='run'), never by title. The listener path is /hook/<id>. A regex or   written through a
  heredoc, sed or the Edit tool can arrive changed: build backslashes with String.fromCharCode(92) and read the line back.
- Guard traps: `checkout` before every edit, again after each check-in; commit BEFORE check-in; `git add` takes literal paths; `take git` / `take build` each in
  their own call (a background script that takes `build` itself, then runs `node --test`, worked: see c94 and Saved/scratch/run_*.sh); delegation is off; the
  build lock was the bottleneck all cycle (waits up to 35+ min: loop on `take` for up to 2 h in ONE background command). BACKLOG.md is shared: hold it only
  while editing. identity `-c user.name=otto-security -c user.email=otto-security@localhost`. Run tests on `git archive HEAD .` exports with
  SANTO_LABASE_CONFIG, SANTO_VERDE_CONFIG and ANTHROPIC_API_KEY blank. A `cd` into an export moves the shell: cd back.
  An inline `python - <<EOF` that edits even a scratch file was refused by the guard: use the Edit / Write tools. Never hold `build` in a long job (cap it with
  `timeout`, under 10 min). A probe that imports from the shared working tree measures others' UNCOMMITTED code: import from an export. Under `--test` a `todo`
  row that passes and one that fails look alike in the default output: use `--test-reporter=tap` ("ok" = it passes, "not ok" = it still fails).

=== WHAT TO BUILD NEXT (top-down) ===
1. Read BACKLOG.md for anything addressed to security since 3caacf4 (search "-> security" and "security:"), then review new security-relevant commits.
   Best findings so far came from timing new regexes on hostile text and from probing a new guard with the shapes it does not name. Time BOTH shapes: a repeated
   unit (include U+2028; Saved/scratch/sec95_redact_cost.mjs) and one opening plus a long run of one character (Saved/scratch/sec95_runs.mjs, which needs a
   new function added to its list).
2. Any new admin GET route: decide it in admin_routes.test.ts AND permissionFor (the GET default is `read`).
3. If the Director says yes to a case on `escalate`, check its effect on quiet unrecognised events and add rows.
4. If core wires CELIA into the engine, review it. IDEAS-security round 3 #3-#5 need files that Tools/otto_categories.json gives core.
5. If core changes how large events are read, re-measure: c93/cost_two_pass.ts (run from its folder with a relative export path).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/security/QUEUE_IDLE.json` (plain JSON) with a non-empty "examined" list. EVERY entry is an object with "item" (the backlog item by name)
and "why_not_actionable" (a sentence saying what it waits on: a decision, a device, new input); the Stop hook rejects any other shape. Do not invent work.
The supervisor reads this file; an unexplained idle is a defect.
