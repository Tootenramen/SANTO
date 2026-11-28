Continuing work on SANTO. You are OTTO's worker for category experience. Read `Tools/otto/experience/NEXT_SESSION_PROMPT.md`'s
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


=== WHERE THINGS STAND (2026-11-27, cycle 9) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty: every open item waits on another lane, on an
engine that is not installed, or on the Director (Saved/otto_sessions/experience/QUEUE_IDLE.json).

Landed this cycle (one commit each; the commit message has its proof line):
- 19bfbf8 Home leads with what needs a person; it never says "nothing" unless everything was read.
- 07c74ba keyboard keys for First light, Briefing and POWER; the palette offers only what the role can do.
- 2da1b73 Approvals shows links waiting on someone else, with Withdraw.   d3e8ca8 signed audit export, checked by the offline verifier.
- cb98f26 dead-letter requeue on a run, with a warning first.   9c7a078 scheduled workflows can be built and saved (they read "on undefined" before).
- c835728 pack settings.   a640a32 + 5169dcf viewer, analyst and approver walks; a role is not offered what the server would refuse.
- 1fe6572 APP-14 "Choose the output".   c0dec94 "Open the case" opens that case.   40e86b9 full run queue said out loud.   12cb484 decoy secrets.

Verified at 12cb484: web build --check up to date; web + ui_render + admin_routes + brand tests 45 pass 0 fail; e2e GREEN 184/184, 108 screenshots,
axe 0, `Saved/screens/2026-11-27T10-36-38`; XSS browser proof GREEN, 21/21 pages inert, `Saved/screens/xss-2026-11-27T10-41-26`.
Full npm test was NOT run by this lane. The docs lane's run at e537d39 (earlier than the last commits) reported 846 tests, 844 pass, 1 fail: the
typecheck, because TypeScript is not installed. `bash Tools/otto_verify.sh` is refused to workers by the guard.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; the queue warning against a really full queue
(SIMULATED status only); pack settings against a real pack host; tripping a decoy from the console; a schedule actually firing; the rollback
confirm dialog; password sign-in inside a tenant console.

How to run (take the build lock first):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts
  HF_E2E_NODE_MODULES=C:/Users/gusta/Desktop/HYPERFLOW/Tools/otto_dashboard/node_modules timeout 480 node web/e2e/run.mjs   (about 4 minutes)
  same variable, node server/security/xss_e2e.mjs

Traps:
- The bootstrap token is retired midway through the e2e (first admin created): checks after that must use the signed-in page or its token.
- A modal survives a hash change; reload or press Escape. Screenshot a dialog only after its fade (about 700 ms).
- A check that forces 500s removes only those entries from consoleErrors.
- Workflows are enabled with PATCH /api/workflows/:id {enabled}. Booleans come back as 1/0.
- Native element.append(null) prints "null"; use add() or "".
- .light-samples > li > span stretches: wrap a badge in a div. Text beside a warnline icon needs its own span with flex:1.
- Quoted bash heredocs have collapsed backslashes: write patch scripts with the Write tool and node --check them.
- Build lock: queue with a background `until bash Tools/otto_lock.sh take build otto-experience "why"; do sleep 2; done`; wait on `^exit=`, not "exit".
- Take the git lock in a separate earlier call; commit with `-- <paths>`. Other lanes leave uncommitted files in the tree.

=== WAITS ON OTHERS ===
- core: approval preview shows raw templates for case steps; GET /api/packs does not return saved non-secret config; GET /api/hooks does not
  return canary (decoy hooks cannot be labelled).
- ai + core: CECELIA ranking is in server/ai/priority.ts (928ecf7) but no route or briefing uses it (APP-10); ANA memory (APP-11); APP-12.
- packs + ai: APP-15.
- DIRECTOR: has this lane's page-matched look been seen? Only VERDE got that report. A timed first run by a real first-time user.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line in BACKLOG.md.
2. As each core/ai item above lands, wire the console to it: resolved values on the approval card; prefilled pack settings; create and label
   decoy webhooks; CECELIA's ranking on Home and Briefing.
3. If the app and the live SANTO page differ (MISSION.md), that outranks an idle queue: compare them before declaring one.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
