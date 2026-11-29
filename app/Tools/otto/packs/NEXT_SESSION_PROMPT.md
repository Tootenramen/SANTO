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

=== WHERE THINGS STAND (2026-11-28, packs cycle 13) ===
- cea9d60, a674e64, 95c896b, 0843caf and neighbours: a vendor that refuses inside a success reply is no longer read as done. `accepted_when` on CrowdStrike,
  SentinelOne (at least as many as asked), Cloudflare, Slack, Linear, Entra ID revoke, Defender isolate/release; templates open a "NOT confirmed" case or say
  so on the approval card; gallery test requires every such call's reply to be read; packs/accepted.test.ts holds accepting and refusing replies per rule.
- 79addaf, 95c896b: one failed approved action no longer drops the others (`fail_at_end`, 8 templates; templates/second_action.test.ts).
- 2a58749: a failed notice BEFORE the approval no longer cancels the approval (17 templates; card says it failed; offboarding does not wait for an answer
  to a question never delivered). f0348a1: a failed page/ticket BEFORE the first case no longer loses the case (4 templates).
  079ae82: gallery rule in templates/notice_outage.test.ts; a new unguarded call there needs a listed reason (MAY_STOP).
- 193206d: type error in second_action.test.ts fixed.
- Verified: full `npm test` at 2d5228b in the SHARED tree: 1155 tests, 1148 pass, 3 fail, 1 skip, 3 todo (Saved/otto_sessions/packs/verify_cycle13.txt).
  The 3: typecheck (TypeScript not installed) and 2 in server/engine/ai_floor.test.ts. core had uncommitted engine work in the tree; that file passes
  16/16 on clean exports of 2d5228b and e636333. Clean export of 49d5652, packs-side suites: 349 pass 0 fail (c13_export.txt).
  Unpinned tsc 7.0.2 (not the pinned 5.9): 0 errors, last run after the gallery rule (079ae82).
  `bash Tools/otto_verify.sh` is refused to workers by the guard (known, in BACKLOG); I ran `npm test`, which is what it runs.
- Process slip: the two ai_floor export checks (16 tests each) ran WITHOUT the build lock. Take the lock for export runs too (run_in.sh does).
- Unproven: nothing has run against a live vendor API; all replies are our own stand-ins. Entra/Defender/CrowdStrike reply shapes were read as search
  extracts only (URLs in packs/README.md and packs/CROWDSTRIKE_SOURCES.md). Okta has no accepted_when (status code only).
- Left on purpose (listed in BACKLOG): five decision lookups and access-request-requester-check still stop the run when they fail;
  endpoint-isolation files no ticket after a failed containment (tests/qa_draft_path.test.ts pins it; core writes run_failed on the case).
- A run that ends failed after approved actions lands in the dead letters; a requeue asks again and would send them again.
- Helpers (gitignored, Saved/otto_sessions/packs/): run_tests.sh (build lock + packs suites), run_in.sh (same, in an export dir), run_tsc.sh,
  wait_for.sh, verify.sh. The lock is contended: run in the background with PACKS_WAIT=3000, write a .status file, then wait_for.sh.
- TRAPS: never wrap a locked script in `timeout` (it leaves the lock held). Heredocs here eat backslashes: use the Write/Edit tools for regexes.
  The guard needs literal paths in `git add`; check out in one call, `git add` in a later one. `rm -rf "$(...)"` is refused: print the path first.
  TaskStop does not end Windows child processes: list them and taskkill the tree.

=== WHAT TO BUILD NEXT (priority order; pull top-down, never stop between items) ===
0. Read the top of BACKLOG.md for new asks to packs (core and ai were committing engine and drafting changes as this cycle ended).
1. If the Director asks for it: the five decision lookups open an "UNKNOWN" case and still ask, in place of stopping (see MAY_STOP in notice_outage.test.ts).
   If the Director approves the urlscan recommendation in BACKLOG: gate or trim the scan in phishing-triage and update its fixtures.
2. SANTO-PACKS-2 remainder: onboarding (experience lane) and a timed real first-time user (needs a person).
3. Re-read the 10 BLOCKED sources in docs/market/CAPABILITIES.md (needs a person with a browser), then docs/market/check_sources.mjs.
4. When the Director supplies vendor credentials: promote packs from SIMULATED to verified.
5. Otherwise deepen existing templates rather than adding more. Tried at the end of this cycle: 62 `200 {}` / HTML replies to GET lookups, 14 templates
   (`run_probe.sh odd`, c13_odd.txt). 6 lose the approval (azure-owner-grant, employee-credential-breach, entra-risky-user-response); read in the
   workflows, each still opens a case that says why. Not tried: POST lookups, or fixtures that expect no case and no approval.
The queue is idle: Saved/otto_sessions/packs/QUEUE_IDLE.json.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/packs/QUEUE_IDLE.json` with an "examined" list of {item, why_not_actionable} entries. Do not invent work.
