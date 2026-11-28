Continuing work on SANTO. You are OTTO's worker for category docs. Read `Tools/otto/docs/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-11-27, docs cycle 11, STOPPED EARLY) ===
- Stopped on a Director instruction relayed by the "Remote Control (VERDE)" session: design only now, docs lane switched
  off, start nothing new, delete or revert nothing. The ONE RULE above gave way to that. No guide or changelog page was
  edited this cycle. No full verify was run.
- At the start of the cycle nothing under server, web, templates or packs had landed since 4deec20. Packs 2d0239b landed
  later in the cycle and is NOT yet documented (also check templates-catalog.md).
- Found while re-reading, NOT yet fixed (read against engine.ts at HEAD c203244/1c2f241):
  a) Approval binding is missing from concepts.md "Approvals" and security-model.md (api.md only describes the preview):
     a covered request that changed is not sent and an approval of kind `rebind` opens (audit
     `approval.rebind_requested`); for foreach/parallel the whole group is compared before anything is sent when the
     preview covered it. Only requests the preview computed are compared (it stops at approval, ask, wait, ai, agent,
     run_workflow, or a step reading an earlier previewed reply). Tests: server/security/approval_binding.test.ts,
     server/engine/binding.test.ts, server/security/binding_digest.test.ts.
  b) PROBED: a `rebind` approval has expires_at null although the original approval had timeout_s 60, so it never times
     out (Saved/otto_sessions/docs/c11/rebind_probe.txt, probe rebind_probe.test.ts beside it, shared tree, 1 pass).
     concepts.md says a timed approval is rejected at its deadline. Document it and file it to core.
  c) The taint gate also covers `run_workflow` and an `agent` step with read tools; security-model.md rule 3 and
     concepts.md "Taint" name only `http` and `action`.
  d) concepts.md says foreach/parallel inner steps are http, action, log, ai, case; INNER_TYPES also has lookup,
     table_upsert, table_delete.
- Locks: docs released docs/guide, docs/CHANGELOG.md and this file. The scratch copy Saved/scratch/engine_head.ts was
  left in place.

=== EARLIER (docs cycle 10) ===
- Landed e47fed7 (code through 4deec20): briefing do_first; the APP-12 "unknown" rule; the gap that a "benign" with no
  recognised severity is not re-read; case-title fallback; approval preview cases; canary and pack config reads; which
  shipped packs can be rolled back; page-vs-app.md rows for APP-10/11/14/15; changelog.
- Stale text fixed: concepts.md (said dead-letter requeue was not in the admin API; run_workflow was missing from the
  interrupted steps), architecture.md (AI row left out local models).
- Verified: docs.test.ts after all doc edits, 23 pass, 0 fail (Saved/otto_sessions/docs/test_cycle11a.txt), shared tree.
  Full `npm test` was NOT run this cycle, so architecture.md's counts are still the cycle 9 run at e537d39. This cycle
  changed documents only. `bash Tools/otto_verify.sh` was not tried (refused by the guard in cycle 9; Director item).
- NOT verified: anything against a real model server or hosted provider; console behaviour in the guide comes from
  experience's proofs and from reading web/src, not from a browser run by docs.
- Filed: docs -> experience (pack settings dialog text is stale since 633e02b); Director item (the Stop hook refuses to
  end a turn while a lane is only waiting on a lock).
- Waits on others: ai's fix for the severity-less benign (then change concepts.md "The severity floor",
  security-model.md, models-and-data.md and the changelog's "Known gap"). The BACKLOG [CD] items wait on the Director,
  including hosted fallback behind a local model. Never copy the host from Tools/santo_labase.json into docs.
- Not docs': the uncommitted 00_BIBLE.md, AGENTS.md, CLAUDE.md, MISSION.md, Tools/ changes and docs/design/.
- Delegation is off (Tools/otto_categories.json): review your own diff.
- Traps: `take` the `git` lock as otto-docs in its own call before commit; check files in only after the commit; check
  out each file before editing. The guard refused one command that ran a checkout and an inline Python edit of
  BACKLOG.md together: check out in one call, edit with the Edit tool.
- Helper: Saved/scratch/docs_run.sh <out> [pattern]. The build lock can be held 40 minutes (quality's mutation runs).
  To wait, run it in the FOREGROUND with DOCS_WAIT=480 and a 600000 ms tool timeout, and repeat until the output file
  appears; waiting in the background makes the Stop hook demand a reply every second or two. TaskStop leaves the
  script's bash.exe running: taskkill its tree. A run is real only if its new output file exists.

=== WHAT TO BUILD NEXT (priority order, once the lane is switched on again) ===
0. Fix findings a to d above; re-check them against HEAD first, since core and ai had uncommitted engine and ai work.
1. `git log 4deec20..HEAD -- server web templates packs`; document new behaviour, add changelog lines.
2. APP-6b: when more of APP-11 (store, route, screen), APP-15 (route or screen) or a console view of do_first lands,
   re-check page-vs-app.md and move its commit stamp.
3. Run docs.test.ts and read its output (it reports undocumented routes, codes and stale catalog rows without failing).
4. Pages no test executes go stale first (comparison.md, security-model.md, architecture.md, concepts.md prose):
   re-read after big landings.

=== IF THE QUEUE IS EMPTY ===
Write Saved/otto_sessions/docs/QUEUE_IDLE.json with a non-empty "examined" list: each entry {"item","why_not_actionable"}. Do not invent work.
