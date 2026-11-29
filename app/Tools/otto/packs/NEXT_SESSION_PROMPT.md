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

=== WHERE THINGS STAND (2026-11-29, packs cycle 14) ===
Commit messages were rewritten by another session mid-cycle (36913b5), so ids quoted in older BACKLOG notes may not resolve. These do.
- 9a8b631: a Have I Been Pwned reply with no breach list is UNKNOWN, not "no breach on record".
- 2113cdc, 0ee9571: booleans sent as text, yes/no or 1/0 no longer close an alert; templates use bool() (templates/string_booleans.test.ts).
- 6240e3e, 4c7cdf4: a missing or non-numeric deciding field opens a "NOT judged" case (templates/missing_fields.test.ts, fixture_run.ts).
- 60c7265: serverless-function-backdoor matches CloudTrail's CreateFunction names and a newly created public URL.
- a93fe66: another capitalization no longer ends 8 templates quietly (VARIANTS in gallery.test.ts).
- dd6d994: found that a missing, "." or ".." value moved a write (a DELETE could reach the API root). core fixed it in the engine
  (f5ca5ad, then 92b2e56 and cfcbba4); templates/path_segments.test.ts is its rule. I agreed with core's change to that test.
- 7f759a5: 26 approval cards name the id the approved write acts on, "MISSING" when absent (templates/card_target.test.ts).
- 3ee1e1d: five chat packs declare `escape`; 14 templates wrap quoted values in chat_safe() (templates/chat_text.test.ts).
- 6d54548: gallery.test.ts alone 217 s -> 47 s, 123 pass both times (one run each, shared machine).
Verified:
- Full npm test on a clean export of 8dcc4ed: 1393 tests, 1388 pass, 4 fail, 1 skip (c14b_full.txt). The 4: typecheck (pinned
  TypeScript not installed), selfhost.md (an export is not a git repository), and two route tests waiting for security's permission
  row for GET /api/secrets/limits. Unpinned tsc: 0 errors (c14b_tsc.txt).
- Packs and docs suites (packs, templates, server/packs, docs.test.ts) in the SHARED tree: 476/476 (c14_final.txt), run after
  6d54548. The tree also held other lanes' uncommitted work (core: engine.ts, url_path.ts), so this is not a clean-commit result.
- NOT rerun: the full suite after 8dcc4ed (core, quality, docs and 6d54548 landed since). `bash Tools/otto_verify.sh` is refused
  to workers by the guard; `npm test` is what it runs.
Unproven: nothing has run against a live vendor API or chat service; all replies are our own stand-ins. AWS event names behind
60c7265 were read as a search summary; the requestParameters.authType path is unverified. That <!channel> pings is from memory.
Limits of the new rules: missing_fields and string_booleans see only fields some fixture decides on; path_segments covers http
steps fed by event.body, not pack actions; card_target does not follow lookup outputs (two writes, both looked up from a key);
chat escaping does not cover webhook.post_json, ticket, paging, SMS, mail or status-page packs, or ticket titles.
Waits on the DIRECTOR (BACKLOG, FOR THE DIRECTOR): [CD] a trigger that needs the deciding field starts no run when it is absent
(recommendation: show per hook the events no workflow picked up); whether repeated "NOT judged" cases are joined; and the older
ones: five decision lookups plus access-request-requester-check stop the run on failure (MAY_STOP); endpoint-isolation files no
ticket after a failed containment; a requeue of a failed run would send approved actions again; Okta has no accepted_when.
Not packs: directory-enumeration starts no run on a non-number count (same [CD] trigger question).

Process slip: one run of the static card rule went without the build lock.
Helpers (gitignored, Saved/otto_sessions/packs/): run_tests.sh <out> [files] (build lock; packs suites by default; PACKS_WAIT),
node_locked.sh, full_export.sh <exportdir> <testout> <tscout> (export with: git archive HEAD . | tar -x -C <empty dir>),
wait_for.sh, wait_backlog.sh, checkin_all.sh. The lock is contended: run in the background with PACKS_WAIT=3000 and a long
timeout, write a .status file ending rc=, then wait_for.sh.
TRAPS: never wrap a locked script in `timeout`. Heredocs here eat backslashes: use the Write/Edit tools for regexes. The guard
needs literal paths in `git add` (relative to app/), refuses a loop that passes a variable to otto_lock.sh checkin (use
checkin_all.sh), and refuses `git checkout --`. Checking out ~30 files takes over 120 s. TaskStop does not end Windows child
processes: list them and taskkill the tree.

=== WHAT TO BUILD NEXT (priority order; pull top-down, never stop between items) ===
0. Read the top of BACKLOG.md for new asks to packs (core was still changing the URL path rule as this cycle ended). Then run the
   full suite on a clean export.
1. If the Director asks for it: the five decision lookups open an "UNKNOWN" case and still ask (MAY_STOP in notice_outage.test.ts).
   If the Director approves the urlscan recommendation: gate or trim the scan in phishing-triage and update its fixtures.
2. SANTO-PACKS-2 remainder: onboarding (experience lane) and a timed real first-time user (needs a person).
3. Re-read the BLOCKED sources in docs/market/CAPABILITIES.md (needs a person with a browser), then docs/market/check_sources.mjs.
4. When the Director supplies credentials: promote packs from SIMULATED to verified; try chat escaping on a real channel.
5. Otherwise deepen existing templates rather than adding more.
The queue is idle: Saved/otto_sessions/packs/QUEUE_IDLE.json.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/packs/QUEUE_IDLE.json` with an "examined" list of {item, why_not_actionable} entries. Do not invent work.
