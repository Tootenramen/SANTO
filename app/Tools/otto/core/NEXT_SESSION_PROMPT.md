Continuing work on SANTO. You are OTTO's worker for category core. Read `Tools/otto/core/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-27, STOPPED by order, relayed by the VERDE session) ===
The order: "Director: design only now; your lane is switched off. Start nothing new, free any lock, keep uncommitted work
(delete or revert nothing)". Start no building until the Director turns the core lane back on.
Director priorities are the last section of MISSION.md ("DIRECTOR 80/20").

UNCOMMITTED, KEEP IT (all core locks are released, so check git diff before assuming nobody else touched these)
1. APP-12 trust gap (priority 1, core half). server/engine/engine.ts branchesOnUnknown(): "unknown" is written only when
   the verdict list names it AND some `when` has `steps.<id>.output.json.verdict == 'unknown'` (no negation); else
   "suspicious". Tests: server/engine/ai_floor.test.ts. docs/security/THREAT_MODEL.md: the core gap entry rewritten.
2. Shared rollback. engine.sharedUndos(); rollbackRun(..., sharedOk) refuses "shared_with_other_run" and names the run;
   POST /api/runs/:id/rollback takes shared_ok: true; GET .../compensations rows have shared_with[].
   (server/engine/engine.ts, server/http/admin.ts, server/engine/rollback_shared.test.ts)
   PROOF SO FAR for 1+2: Saved/otto_sessions/core/app12_rb_tests.txt (engine, security, http, packs/rollback):
   263 tests, 261 pass, 1 fail, 1 todo. The new tests for both passed. The 1 fail was THREAT_MODEL.md citing the old
   name of a renamed test; the doc was edited afterwards and NOT RERUN. So: not committed.
   STILL TO DO: rerun; remove core's `todo` mark in server/security/trust_rule.test.ts ("a list that names unknown...")
   only after seeing that test pass (ai had the file checked out, removing its own mark); full verify; commit.
   Then tell: docs (concepts.md "The severity floor" still states the old APP-12 rule; api.md rollback needs shared_ok and
   shared_with), experience (rollback dialog says "This does not check other runs", which stops being true; without a
   shared_ok button a person refused in the console cannot go on), and tick the two BACKLOG items.
3. Priority 3, engine half: NOT WORKING YET, nothing imports it.
   server/drafted.ts (needs ai's server/ai/drafts.ts, which was uncommitted): list / one / approve. The approval hash
   covers the exact workflow plus each used pack's sha256, effective config and egress hosts; approve is all-or-nothing.
   server/drafted.test.ts: the whole path over the admin API with a local CrowdStrike stand-in. Marked todo; NEVER RUN.
   NOT APPLIED: Saved/otto_sessions/core/patch_dry.mjs (local, gitignored): in a person's dry run only, an unset secret
   becomes UNSET-SECRET-<NAME>, the result lists missing_secrets, and the egress pre-check is skipped only for a URL a
   stand-in left without a host (flag from run state, never from URL text). Real runs and approval-binding previews still
   fail on an unset secret. docs/guide/templates.md quotes "unknown secret CF_API_TOKEN" and docs tests may need docs.
   NOT WRITTEN: app.ts wiring (makeDrafted deps: hookShape from hooks.shape_json, save = saveWorkflow with enabled:false;
   a tryDraft like tryTemplate on one(hid,tid).workflow returning hash, fixture, triggered, missing_secrets) and routes:
   GET /api/hooks/:id/drafts?pack=a,b&limit=n ; POST /api/hooks/:id/drafts/:template/try {fixture?} ;
   POST /api/hooks/:id/drafts/approve {drafts:[{template_id,hash}]}, 403 human_session_required unless p.kind ===
   "session" and not BOOTSTRAP. authz.ts is security's: until they add rows the POSTs are admin-only (deny by default).
   These route shapes were not yet sent to experience or written in BACKLOG.md.
CHECKED AT STOP: createApp + makeAdmin + drafted.ts load from the working tree (Saved/otto_sessions/core/loadcheck.mjs:
LOAD OK, 52 packs, 81 templates, audit verifies); main.ts parses. No server was started and no test was run after the stop.
My queued wait script survived TaskStop and was killed with taskkill /T.
NOT VERIFIED: bash Tools/otto_verify.sh. NOT PUSHED.

WAITS ON THE DIRECTOR (top of BACKLOG.md): unchanged from before; plus turning the core lane back on.

=== WHAT TO BUILD NEXT (priority order, once the lane is on) ===
1. Finish and commit 1 + 2 above (rerun, trust_rule todo mark, full verify).
2. Apply patch_dry.mjs, wire drafted.ts, run drafted.test.ts, remove its todo, send experience the route shapes.
3. security's authz rows for the draft routes; the 10 MB max_body item.

=== OLDER TRAPS (still true; full cycle history is in git log of this file) ===
- A bare `python -` or python3 heredoc hangs the Bash tool. The guard refuses `git commit --amend` and `git checkout <file>`.
- No git identity is configured: git -c user.name=otto-core -c user.email=otto-core@localhost. `take git` before add/commit,
  in a separate command (Saved/otto_sessions/core/commit.sh "<msg>" <files> does the commit).
- Take the `build` lock in its own command before npm test, tsc, or even listing node_modules.
- server/security/** is security's: every new admin route needs their row before HEAD is green.
- The Bash tool collapses doubled backslashes: use Edit, or Write for patch scripts that contain regexes.
- A test that starts server/main.ts must set SANTO_LABASE_CONFIG="" and SANTO_VERDE_CONFIG="".
- A new index can change other queries' plans: run server/store/query_plans.test.ts and EXPLAIN anything that sorts.
- docs/guide/*.md pages are executed by docs.test.ts: changing output order or wording can turn a docs-owned page red.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/core/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
