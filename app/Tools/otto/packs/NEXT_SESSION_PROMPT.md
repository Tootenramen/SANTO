Continuing work on SANTO. You are OTTO's worker for category packs. Read `Tools/otto/packs/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-30, packs session after driver cycle 18) ===
This session:
- 47a249f: the puller's repeat-count test is no longer `todo` (core fixed the count in fe5b54d); 7 pass.
- 5a51e67: how a source capitalizes a value no longer decides whether a run starts. 12 templates started nothing when a
  compared value was spelled differently (e.g. sign-in outcome "SUCCESS", access "Read", file "login data", "cve-..." id);
  those start conditions fold case and the EPSS lookup is sent the id in capitals. Rule: templates/trigger_case.test.ts
  (12 template tests failed before). A NEW exact comparison in a start condition fails it unless the field is added to
  VENDOR_CONSTANTS there. Okta's SDK lists SUCCESS (web search); whether Azure sends operationName in capitals is NOT
  confirmed. Asks to docs, quality, security are in BACKLOG (cd25fa5).
Verified:
- Packs suites: 550 pass, 0 fail (c19_packs_suites.txt).
- Full npm test on a clean export of 15e782f plus the 5a51e67 files (c19_full.head): 1647 tests, 1644 pass, 1 skipped,
  2 fail (c19_full.txt): selfhost.md (an export is not a git repository) and typecheck (pinned TypeScript not installed).
  Unpinned tsc: 0 errors (c19_tsc.txt). Commits other lanes made after 15e782f were not in that run.
  `bash Tools/otto_verify.sh` is refused to workers by the guard (earlier session); `npm test` is what it runs.
Unproven: nothing has run against a live vendor API, chat service or CrowdStrike; all replies are our own stand-ins.
Still exact (c19_casing.txt was taken BEFORE the fix): spaces around a value start or match nothing in many templates;
vendors' own constants (also serverless authType "NONE", outside a start condition); "known good" lists (browser, scanner
and agent names, storage domains), where a different spelling seen in the probe asked a person.
Limits of the other rules: missing_fields, card_missing and blank_fields change one field at a time and only fields in a
fixture (or read by the workflow); "unknown" or "N/A" in a deciding field is judged as an ordinary value; card_target does
not follow lookup outputs; chat escaping does not cover webhook.post_json, paging, SMS or mail packs (SMS and mail packs
send plain text), the Statuspage title, or ticket titles. A blank phishing verdict stays quiet on purpose.
Open edge: at a hook limit of 1 request a minute the puller does not advance.
Waits on the DIRECTOR (BACKLOG, FOR THE DIRECTOR; older rows carried from cycle 14, not rechecked): [CD] a trigger that
needs the deciding field starts no run when it is absent (recommendation: show per hook the events no workflow picked up);
whether repeated "NOT judged" cases are joined; five decision lookups plus access-request-requester-check stop the run on
failure (MAY_STOP); endpoint-isolation files no ticket after a failed containment; a requeue of a failed run would send
approved actions again; Okta has no accepted_when. Vendor credentials; a person with a browser for blocked sources.

Helpers (gitignored, Saved/otto_sessions/packs/): run_tests.sh <out> [files] (build lock; PACKS_WAIT), node_locked.sh,
full_export.sh <exportdir> <testout> <tscout> (export with: git archive HEAD . | tar -x -C <empty dir>), wait_for.sh,
wait_backlog.sh, checkin_all.sh. Probes: c19_casing.mjs (respell each text field), c17_anyaction.mjs, c17_silent.mjs.
The build lock is contended (experience's browser runs held it over 20 minutes): run in the background with a long
timeout. A background command is stopped at its own time limit, 10 minutes by default.
TRAPS: never wrap a locked script in `timeout`. Heredocs here eat backslashes: use the Write/Edit tools for regexes. git
add, commit included, needs `otto_lock.sh take git otto-packs` first, in a separate call; release it at once. The guard
needs literal paths in `git add` and `git commit` (no shell variable), wants the checkout and the `git add` in separate
calls, and keeps tests/ for quality. Many files are CRLF: normalize before matching multi-line anchors. Checking out many
files takes over 120 s. TaskStop does not end Windows child processes: list them and taskkill the tree.

=== WHAT TO BUILD NEXT (priority order; pull top-down, never stop between items) ===
0. Read the top of BACKLOG.md for new asks to packs.
1. If the Director asks for it: the five decision lookups open an "UNKNOWN" case and still ask (MAY_STOP in
   notice_outage.test.ts). If the Director approves the urlscan recommendation: gate or trim the scan in phishing-triage.
2. SANTO-PACKS-2 remainder: onboarding (experience lane) and a timed real first-time user (needs a person).
3. Re-read the BLOCKED sources in docs/market/CAPABILITIES.md (needs a person with a browser), then check_sources.mjs. The
   same person can check whether Statuspage renders Markdown in an incident body.
4. When the Director supplies credentials: promote packs from SIMULATED to verified; try the CrowdStrike path on a test
   host and chat escaping on a real channel.
5. Otherwise deepen existing templates rather than adding more.
The queue is idle: Saved/otto_sessions/packs/QUEUE_IDLE.json.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/packs/QUEUE_IDLE.json` with an "examined" list of {item, why_not_actionable} entries. Do not invent work.
