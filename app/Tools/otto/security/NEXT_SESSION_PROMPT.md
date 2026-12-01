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

=== WHERE THINGS STAND (2026-12-01, security cycle 100) ===
- The lane's queue was empty at the end (Saved/otto_sessions/security/QUEUE_IDLE.json). Security looked at product code up to f45769c, and core's HELD
  GuardDuty diff (Saved/otto_sessions/core/guardduty_parked/envelope.diff, by reading only). 8a459ec (ai's handoff) came after; docs were not reviewed.
- LAST TEST RUNS, on clean local clones, globs QUOTED: `server/**` 885/885 on f45769c (212 s, c100/final_server.txt). `tests`, `templates`, `packs`,
  `docs`, `web` on 3d44075: 856 tests, 854 pass, 1 skipped, 1 fail = typecheck, TypeScript not installed (401 s, c100/full_rest.txt); `server/**` on
  3d44075 was 881/881. So `templates/*.test.ts` has now run in this lane. The suite is fast since packs' and quality's temp-folder change.
  `bash Tools/otto_verify.sh` was not tried this cycle (refused by the guard as "control plane" in cycle 94). Do not work around it.
- Landed this cycle:
  - 07b206c: `cases.write` row for `POST /api/runs/:id/checked` (+ route table row). Experience then walked three roles in Edge (13/13, their run).
  - 3d44075: THREAT_MODEL A9 entry for "I checked" with its limits (no separation of duties; the note is not value-masked and every viewer reads audit).
  - b6f4f4d: a `github` hook also takes `X-Hub-Signature: sha256=` when the -256 header is absent (packs' ask; Snyk and Bitbucket Cloud). SHA-1 refused.
    server/security/hub_signature.test.ts. Vendor behaviour is from web search summaries; no real delivery seen.
  - 9082139, f45769c: BACKLOG answers.
- Reviewed, nothing found: 4a9fc8c (redaction held on built events with duplicate keys and `__proto__`, rules written both ways; 11 template CloudTrail
  records read the same offline wrapped or alone, c100/reading_wrapped.txt), cc839f2 (replay refuses a cut record), 7ed8074, d4de758, feaacd4, 261e3eb,
  59afd2f (HTML sinks searched in added web lines; no browser), 917faa4, cbfd22f, ec90c1c. For the checked route, by reading: rollback sets no unconfirmed
  mark, requeue is a new run, parallel and foreach wait for all calls.
- OPEN, core's, asked in BACKLOG: the opener's cost on very many keys (600k keys: openEnvelope 1.8-2.2 s of 2.8 s parseBody); `{ ...record, ...envelope }`
  measured 847 ms against 1813 ms, same keys and values, core's tests NOT run with it (c100/envelope_probe.txt). Do not cap the match itself:
  envelopeRedactPaths depends on it.
- Open at 10 MiB, ai's and core's: five hostile shapes redact in seconds (cycle 95: 6.5-9.5 s; ai later reports 1.7-8.1 s on 6b9e41e).
- WAITS ON THE DIRECTOR: packs' delete of the old test folders in %TEMP% (security added a junction caution in BACKLOG; the PowerShell 5.1 behaviour there
  is FROM MEMORY); whether to keep b6f4f4d or want a separate auth mode; a real Snyk delivery (packs); a case on every agent run that says `escalate` and
  shows nobody ([CD]); strict-by-default egress allowlist (THREAT_MODEL A6 GAP); installing TypeScript; the verify-script refusal and the web-fetch block
  (WebSearch worked this cycle; web-fetch was not tried).
- Limits written in THREAT_MODEL: A3c (attacks no rule recognises; a reply that reaches a later decision only through a data table; a sender naming a
  confirmed important thing raises its own row in "do first"), A4 (a sender who can set a real field gets no planted-target warning); a `/` in an unencoded
  http path value still adds segments (use urlencode()); a hand-written chat or ticket http step is escaped only if it calls chat_safe() (general format
  only); ticket markup split across two quoted values is not caught.
- Nothing that acts calls CELIA yet. Egress, shred and offline-tool limits as in 1427abf, 198f579, 1655e9a, 88574d9; no cloud or NAT64 network was tried,
  and Google's IPv6 metadata address is FROM MEMORY.
- TRAPS: count cases by run (cases.run_id and case_links kind='run'), never by title. The listener path is /hook/<id>. A regex backslash, a "\n" or a U+2028
  written through a heredoc, sed or the Edit tool can arrive changed: read the lines back. A long heredoc holding quotes failed to parse once: write such
  scripts with the Write tool. Agent tools are written {builtin: ...} or {action: ...}; `parallel` takes `branches`. An approval preview CALLS THE MODEL
  for an `ai` branch, so a test that changes something during the pre-check must arm it after the approval. Evidence is under app/Saved/.
- Guard traps: `checkout` before every edit, again after each check-in; commit BEFORE check-in; `git add` takes literal paths; `take git` / `take build` each in
  their own call, and go on only after "LOCK TAKEN"; `release` (not `checkin`) frees a global lock; delegation is off; the guard refuses a shell command that
  runs another category's script, or that edits a script naming Tools/otto_lock.sh (edit scripts with the Write / Edit tools).
- THE BUILD LOCK: run the suite with Saved/scratch/sec100_full.sh (two holds, each under 10 minutes; it gives up by itself; run it in the background with a
  7200000 ms limit; change the clone and evidence folder names). When the harness stops a background script on Windows the bash loop may KEEP RUNNING:
  find it with Get-CimInstance Win32_Process and taskkill /T /F that PID only if it is yours. A Monitor on `otto_lock.sh status` tells you when a path frees.
  Identity `-c user.name=otto-security -c user.email=otto-security@localhost`. Run tests on `git archive HEAD .` exports or a clone, with SANTO_LABASE_CONFIG,
  SANTO_VERDE_CONFIG and ANTHROPIC_API_KEY blank. docs/guide/selfhost.md needs a real clone. A probe that imports from the shared working tree measures
  others' UNCOMMITTED code: import from an export. Use `--test-reporter=tap`.

=== WHAT TO BUILD NEXT (top-down) ===
1. Read BACKLOG.md for anything addressed to security since f45769c (search "security"), then review new security-relevant commits from f45769c on. Best
   findings so far came from timing new regexes on hostile text, from probing a new guard with the shapes it does not name, and from running a removal or
   recovery path with its files really held open. Time BOTH regex shapes: a repeated unit (Saved/scratch/sec95_redact_cost.mjs) and one opening plus a long
   run of one character (Saved/scratch/sec95_runs.mjs; add the new function to its list).
2. When core lands the GuardDuty opener or changes server/hooks/envelope.ts: rerun c100/env.ts and c100/reading.ts (c100 =
   Saved/otto_sessions/security/c100; copy them to a folder beside an export named `exp`), and compare the committed diff with the held one that was read.
3. Any other new admin GET route: decide it in admin_routes.test.ts AND permissionFor (the GET default is `read`). Any new offline tool that writes to a data
   folder: wrap it in whileStopped.
4. If a real Snyk or Bitbucket delivery is ever supplied, check it against hub_signature.test.ts (signed bytes, header spelling).
5. If the Director says yes to a case on `escalate`, check its effect on quiet unrecognised events and add rows. If core wires CELIA into the engine, review it.
6. If core changes how large events are read, re-measure: c93/cost_two_pass.ts (run from its folder with a relative export path).

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/security/QUEUE_IDLE.json` (plain JSON) with a non-empty "examined" list. EVERY entry is an object with "item" (the backlog item by name)
and "why_not_actionable" (a sentence saying what it waits on: a decision, a device, new input); the Stop hook rejects any other shape. Do not invent work.
The supervisor reads this file; an unexplained idle is a defect.
