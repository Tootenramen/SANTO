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

=== WHERE THINGS STAND (2026-11-27, packs cycle 11) ===
- 2710008: templates no longer skip alerts or safety steps on spelling (`lower()`/`num()`; `VARIANTS` table in templates/gallery.test.ts), on a model's severity
  wording (`output_schema` enum), or on a model rating a report low (the five AI triage templates always open a case, before the approval). security reports all
  five open a high case with an always-"low" model. Verified on a clean export of HEAD bff156e: 174 pass 0 fail.
- 631954c + 4c3cc9a: a failed lookup no longer passes for a clean result. ioc-enrichment, ioc-two-source-incident, new-public-ip-exposure and
  employee-credential-breach open an "UNKNOWN" case (core f463e7c gives a failed soft step `{failed, status}`); vulnerability-triage backlog tickets, the GuardDuty
  and password-vault approvals and the breach case title say whether the lookup failed. `SAID` table in gallery.test.ts holds the wording.
- 631954c: APP-7 DONE. templates/samples/first-run.json (8 SIMULATED alerts) + templates/samples.test.ts. The offline rules read the 4 attacks suspicious and
  3 routine ones routine; the self-service password change reads unknown/low (told ai; the sample was NOT reworded). experience inlines this file into web/ui.js:
  if you edit it, run `node web/build.mjs` and commit ui.js with it (or ask experience), and keep the shape samples[]{key,tool,kind,story,event}.
- d6a9759: every soft lookup was then failed in turn (`node Saved/otto_sessions/packs/probe_fail.mjs reads`, 54 injections, 16 templates). Fixed what it
  showed: impossible-travel-ask opened NO case if its notification failed (now case + approval at once); the impossible-travel and phishing approvals did not say
  the lookup or scan failed; critical-alert showed a CrowdSec outage as "no CrowdSec data". Before: HEAD b0bc2be export + new gallery.test.ts fails exactly those 4
  (c19_before.txt); after: 7 template suites 177 pass 0 fail in the shared tree, with core's uncommitted line (c19_after.txt); not re-run on a clean export.
- 6eda2e1, 502c6ca, 7137f09: BACKLOG notes; idea 10 (connector health in the watch briefing) in docs/market/IDEAS-packs.md.
- Evidence (Saved/otto_sessions/packs/): clean export of HEAD bc4562e, 7 suites: 176 pass 1 fail (c15_export.txt). The 1 is core's file (below).
  After 4c3cc9a: coverage+gallery+index 110 pass 0 fail in the shared working tree (c16_after.txt); NOT re-run on a clean export.
- RED ON HEAD: server/packs/templates.test.ts:28 needs "unknown" in the ioc-enrichment step list. core wrote the line in the working tree, still checked out by
  otto-core, and its session ended before committing. Do not edit it (not our category).
- Whole-repo verify NOT run by packs. ai reported npm test on a clean export of efa8172: 822 tests, 817 pass, 4 fail, 1 skipped (one of the 4 is the line above;
  I did not check the other 3). Saved/verify/20261126-ai/npm_test_final.txt.
- Unproven: no pack has run against a live API. Fault injection returned HTTP 500; it did not simulate a 200 reply with an unexpected body.
- TRAP, cost other lanes real time this cycle: TaskStop does NOT end the processes of a background Bash script on Windows. Four "stopped" test scripts kept
  retrying and later took the build lock. After TaskStop, list them with
  Get-CimInstance Win32_Process filtered on your script path in CommandLine, then `taskkill /T /F /PID <the script's bash pid>`, and list again.
- TRAP: the guard reads checkouts before a command runs, so check out in one call and `git add` in the next; chain check-in after a commit with `&&`.

--- cycle 10 ---
- b345595: SANTO-PACKS-2 import half DONE. `templates/import.ts` sends a CSV/JSON export to a `case-import-row` hook (title, severity, source,
  original_id; other columns never sent; idempotency key per record so a re-run adds no cases; stops at the first row if no workflow runs, since a
  template installs DISABLED; secret from SANTO_HOOK_SECRET; unknown flags refused because a `--dryrun` typo really sent). It was never blocked:
  templates/** is ours. Time to first case 832 ms in the last run: MACHINE time on loopback, not a human's.
- b345595: templates/README.md index is generated (`node templates/index.mjs`, freshness test index.test.ts). It had listed 50 of 81 and held a
  shell fragment from my cycle 9 commit. Run the generator after adding or retitling a template.
- b345595: gallery.test.ts replays every approved fixture with each "yes" turned into "no": run rejected, no later call, case or step.
  54 of 63 approval templates had no rejected fixture before.
- 1573e91: BACKLOG updated (SANTO-PACKS-2 PARTIAL; docs' broken-table ask ticked; two new lines at the top: urlscan judgement call, docs ask).
- Verified: node --test templates/{coverage,gallery,import,index}.test.ts packs/library.test.ts = 150 pass 0 fail
  (Saved/otto_sessions/packs/verify_cycle10.txt), and again on a clean export of HEAD de1eb2f, which includes core's 3252072 (missing field equals null):
  150 pass 0 fail (verify_cycle10_head.txt). Whole-repo verify was NOT run this cycle (build lock contended; core reported 3 failures on its own export:
  typecheck, selfhost.md, OPERATIONS.md; not re-checked by me).
- The reject replay can fail: in a throwaway export with decide() forced to "approved", access-request, aws-key-exposed and ransomware-containment
  all failed in "rejected at approval 1" (mutant_cycle10.txt). The run-status assertion fired first, so the later "nothing goes out" assertion was not
  shown to fail on its own.
- Process note: the first run of import.test.ts (8 pass) was made while otto-core held the build lock. Take the lock BEFORE any run.

--- earlier cycles ---
- Cycle 9 landed bc46206: template access-request-requester-check (81 templates; admin role -> requester confirms via `ask`, no/silence -> high case and no grant, yes -> approval -> grant; 5 fixtures incl. manager reject). Then 3d5779e: its ask is now `taint: true` and gallery.test.ts's negative test covers both ask templates (removing `approve` makes the grant fail with tainted_input_requires_approval). Proof: node --test packs/library.test.ts templates/gallery.test.ts templates/coverage.test.ts = 139 pass 0 fail. Queue idle again: Saved/otto_sessions/packs/QUEUE_IDLE.json. ATTACK_COVERAGE.md regenerated, templates/README.md row added. NOT done (docs lane owns them): docs/guide/end-user-tasks.md ("Ready-made templates that use ask" lists 2, should list 3) and docs/guide/templates-catalog.md (regenerate with docs/guide/catalog.ts); BACKLOG.md was checked out by otto-experience so the request could not be filed there: next cycle, add it under FOR THE DIRECTOR if the lock is free. Guard traps: `git add` needs literal paths and the git lock taken first; `sed -i` with variables in the same command is refused.
- Cycle 8 also landed f5698d9 (offboarding-manager-handover, 80 templates) and a negative test proving its tainted ask answer is refused without the approval (gallery 82 pass). Earlier: 3787bce: template impossible-travel-ask (79 templates; first to use the PAR-9 `ask` + `wait {task}` steps). Gallery harness now supports fixture `answer` (end-user answers via the task link captured from the notify call) and `expire` (clock jump + tick), and asserts the link token is never recorded. CAPABILITIES row 6 -> have. Proof: node --test packs/library.test.ts templates/gallery.test.ts templates/coverage.test.ts = 135 pass 0 fail. Next idea: more `ask` templates (employee-offboarding confirm, access-request requester check). Guard traps: checkout each file path separately (not a dir) in its own command before `git add`; no python writes via shell, use Edit.
- Cycle 7: re-verified only (134 pass 0 fail, same three test files); no pack or template changed; QUEUE_IDLE.json rewritten (plain JSON, 6 examined items).
- Landed and committed (packs lane): PAR-1 capability matrix, PAR-2 41 packs, PAR-3 templates (78, 55 ATT&CK techniques), SANTO-PACKS-1 (Microsoft packs, SIMULATED),
  SANTO-PACKS-2 partial (template case-import-row), error-path lint in templates/gallery.test.ts, CRLF-tolerant templates/coverage.test.ts.
- Verified this cycle: node --test packs/library.test.ts templates/gallery.test.ts templates/coverage.test.ts = 134 pass, 0 fail.
  Last whole-repo npm test (cycle 3/4): 2 known non-packs failures: typecheck (typescript not installed) and admin_routes (a new admin route awaits its permission pin from security).
- Placeholder / unproven: no pack is tested against a live API (needs the DIRECTOR's credentials); ATT&CK mapping is our own judgement.
- Waiting on the DIRECTOR: vendor credentials to promote packs to verified; the product name; git identity is unset here
  (commits use -c user.name="OTTO packs" -c user.email=otto-packs@santo.local).
- Queue is idle. Saved/otto_sessions/packs/QUEUE_IDLE.json lists every remaining item with why it is not actionable by the packs lane.
- Traps: checkout needs the name otto-packs before Write; `take git` before `git add`; others hold uncommitted docs/ changes, so `git add` only your own paths; use the Write tool for big files.

=== WHAT TO BUILD NEXT (priority order; pull top-down, never stop between items) ===
0. Check that server/packs/templates.test.ts is committed (`git status --short server/packs`); if not, leave it to core and keep the BACKLOG line.
1. SANTO-PACKS-2 remainder: first-run onboarding (experience lane) and a timed run by a real first-time user (needs a human). If the Director approves
   the urlscan recommendation in BACKLOG, gate or trim the scan in phishing-triage and update its fixtures.
2. Re-read the 10 BLOCKED sources in docs/market/CAPABILITIES.md by hand (needs a human), then re-run docs/market/check_sources.mjs and review the diff.
3. When the DIRECTOR supplies credentials: promote packs from SIMULATED to verified.
4. Otherwise deepen existing templates (richer fixtures, real error paths) rather than adding more; then BACKLOG.md from the top of the packs lane.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/packs/QUEUE_IDLE.json` with an "examined" list of {item, why_not_actionable} entries. Do not invent work.
